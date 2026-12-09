package com.agentmarket.backend.service;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletOutputStream;
import jakarta.servlet.WriteListener;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletResponseWrapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.concurrent.atomic.AtomicBoolean;

@Component
@Order(Ordered.LOWEST_PRECEDENCE)
public class AgentDownloadTrackingFilter extends OncePerRequestFilter {
    private static final Logger log = LoggerFactory.getLogger(AgentDownloadTrackingFilter.class);
    private static final String CANDIDATE_ATTRIBUTE = AgentDownloadTrackingFilter.class.getName() + ".candidate";
    private static final String COUNTED_ATTRIBUTE = AgentDownloadTrackingFilter.class.getName() + ".counted";
    private final AgentDownloadCountService counts;

    public AgentDownloadTrackingFilter(AgentDownloadCountService counts) {
        this.counts = counts;
    }

    public static void mark(HttpServletRequest request, String agentId, long size) {
        request.setAttribute(CANDIDATE_ATTRIBUTE, new Candidate(agentId, size));
        if (!(request.getAttribute(COUNTED_ATTRIBUTE) instanceof AtomicBoolean)) {
            request.setAttribute(COUNTED_ATTRIBUTE, new AtomicBoolean());
        }
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return !"GET".equals(request.getMethod()) || !path.startsWith("/api/agents/")
                || !path.endsWith("/download");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        CountingResponse counted = new CountingResponse(response);
        // ResourceHttpMessageConverter가 본문을 기록한 뒤에만 여기로 돌아온다.
        chain.doFilter(request, counted);
        Object value = request.getAttribute(CANDIDATE_ATTRIBUTE);
        if (!(value instanceof Candidate candidate) || request.isAsyncStarted()
                || request.getHeader("Range") != null
                || counted.getStatus() != HttpServletResponse.SC_OK
                || candidate.size() <= 0 || counted.bytesWritten() != candidate.size()) {
            return;
        }
        // 쓰기·flush 오류가 있으면 이 지점에 도달하지 못하므로 집계하지 않는다.
        counted.flushBuffer();
        // OncePerRequestFilter의 표시는 dispatch가 끝나면 제거된다. 요청 속성은 남겨 재진입도 막는다.
        AtomicBoolean countedOnce = (AtomicBoolean) request.getAttribute(COUNTED_ATTRIBUTE);
        if (countedOnce == null || !countedOnce.compareAndSet(false, true)) return;
        try {
            counts.increment(candidate.agentId());
        } catch (RuntimeException exception) {
            // 전송 후 응답을 되돌릴 수 없으므로 실패를 기록해 운영자가 보정할 수 있게 한다.
            log.error("Agent 다운로드 통계 갱신에 실패했습니다. agentId={}", candidate.agentId(), exception);
        }
    }

    private record Candidate(String agentId, long size) { }

    private static class CountingResponse extends HttpServletResponseWrapper {
        private ServletOutputStream countingStream;
        private long bytesWritten;

        CountingResponse(HttpServletResponse response) { super(response); }

        long bytesWritten() { return bytesWritten; }

        @Override
        public ServletOutputStream getOutputStream() throws IOException {
            if (countingStream == null) {
                ServletOutputStream delegate = super.getOutputStream();
                countingStream = new ServletOutputStream() {
                    @Override public boolean isReady() { return delegate.isReady(); }
                    @Override public void setWriteListener(WriteListener listener) { delegate.setWriteListener(listener); }
                    @Override public void write(int value) throws IOException {
                        delegate.write(value);
                        bytesWritten++;
                    }
                    @Override public void write(byte[] bytes, int offset, int length) throws IOException {
                        delegate.write(bytes, offset, length);
                        bytesWritten += length;
                    }
                    @Override public void flush() throws IOException { delegate.flush(); }
                    @Override public void close() throws IOException { delegate.close(); }
                };
            }
            return countingStream;
        }
    }
}
