package com.agentmarket.backend;

import com.agentmarket.backend.service.AgentDownloadCountService;
import com.agentmarket.backend.service.AgentDownloadTrackingFilter;
import jakarta.servlet.ServletOutputStream;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.WriteListener;
import jakarta.servlet.http.HttpServletResponseWrapper;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.io.IOException;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.times;

class AgentDownloadTrackingFilterTests {
    private final AgentDownloadCountService counts = mock(AgentDownloadCountService.class);
    private final AgentDownloadTrackingFilter filter = new AgentDownloadTrackingFilter(counts);

    private MockHttpServletRequest request() {
        return new MockHttpServletRequest("GET", "/api/agents/example/download");
    }

    @Test
    void countsOnlyAfterCompleteBodyWrite() throws Exception {
        MockHttpServletRequest request = request();
        filter.doFilter(request, new MockHttpServletResponse(), (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 3);
            response.getOutputStream().write(new byte[]{1, 2, 3});
        });
        verify(counts).increment("example");
    }

    @Test
    void repeatedFilterInvocationForOneRequestCountsOnlyOnce() throws Exception {
        MockHttpServletRequest request = request();
        for (int i = 0; i < 2; i++) {
            filter.doFilter(request, new MockHttpServletResponse(), (req, response) -> {
                AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 3);
                response.getOutputStream().write(new byte[]{1, 2, 3});
            });
        }
        verify(counts, times(1)).increment("example");
        filter.doFilter(request(), new MockHttpServletResponse(), (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 3);
            response.getOutputStream().write(new byte[]{1, 2, 3});
        });
        verify(counts, times(2)).increment("example");
    }

    @Test
    void asyncRedispatchDoesNotCountAgain() throws Exception {
        MockHttpServletRequest request = request();
        filter.doFilter(request, new MockHttpServletResponse(), (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 1);
            response.getOutputStream().write(1);
        });
        request.setDispatcherType(DispatcherType.ASYNC);
        filter.doFilter(request, new MockHttpServletResponse(), (req, response) -> {
            response.getOutputStream().write(1);
        });
        verify(counts, times(1)).increment("example");
    }

    @Test
    void headEmptyBodyAndFailureStatusDoNotCount() throws Exception {
        MockHttpServletRequest head = new MockHttpServletRequest("HEAD", "/api/agents/example/download");
        filter.doFilter(head, new MockHttpServletResponse(), (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 1);
            response.getOutputStream().write(1);
        });
        filter.doFilter(request(), new MockHttpServletResponse(), (req, response) ->
                AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 1));
        MockHttpServletResponse failed = new MockHttpServletResponse();
        failed.setStatus(404);
        filter.doFilter(request(), failed, (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 1);
            response.getOutputStream().write(1);
        });
        verifyNoInteractions(counts);
    }

    @Test
    void rangeHeaderDoesNotCountEvenIfDownstreamSendsFullBody() throws Exception {
        MockHttpServletRequest range = request();
        range.addHeader("Range", "bytes=0-0");
        filter.doFilter(range, new MockHttpServletResponse(), (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 3);
            response.getOutputStream().write(new byte[]{1, 2, 3});
        });
        verifyNoInteractions(counts);
    }

    @Test
    void outputWriteFailureAndShortBodyDoNotCount() throws Exception {
        MockHttpServletRequest request = request();
        var failing = new HttpServletResponseWrapper(new MockHttpServletResponse()) {
            @Override public ServletOutputStream getOutputStream() {
                return new ServletOutputStream() {
                    private int written;
                    @Override public boolean isReady() { return true; }
                    @Override public void setWriteListener(WriteListener listener) { }
                    @Override public void write(int value) throws IOException {
                        if (++written == 2) throw new IOException("test-only output failure");
                    }
                };
            }
        };
        assertThrows(IOException.class, () -> filter.doFilter(request, failing, (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 3);
            response.getOutputStream().write(new byte[]{1, 2, 3});
        }));
        verifyNoInteractions(counts);

        filter.doFilter(request(), new MockHttpServletResponse(), (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 3);
            response.getOutputStream().write(new byte[]{1, 2});
        });
        verifyNoInteractions(counts);
    }

    @Test
    void flushFailureDoesNotCount() {
        var failing = new HttpServletResponseWrapper(new MockHttpServletResponse()) {
            @Override public void flushBuffer() throws IOException {
                throw new IOException("test-only flush failure");
            }
        };
        assertThrows(IOException.class, () -> filter.doFilter(request(), failing, (req, response) -> {
            AgentDownloadTrackingFilter.mark((MockHttpServletRequest) req, "example", 1);
            response.getOutputStream().write(1);
        }));
        verifyNoInteractions(counts);
    }
}
