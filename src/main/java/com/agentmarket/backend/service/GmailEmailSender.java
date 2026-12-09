package com.agentmarket.backend.service;

import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.exception.EmailAuthException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailException;
import org.springframework.mail.MailParseException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

@Service
public class GmailEmailSender implements EmailSender {
    private final JavaMailSender mailSender;
    private final String username;
    private final String appPassword;

    public GmailEmailSender(JavaMailSender mailSender,
                            @Value("${GMAIL_USERNAME:}") String username,
                            @Value("${GMAIL_APP_PASSWORD:}") String appPassword) {
        this.mailSender = mailSender;
        this.username = username;
        this.appPassword = appPassword;
    }

    @Override
    public void ensureConfigured() {
        if (username.isBlank() || appPassword.isBlank()) {
            throw new EmailAuthException(HttpStatus.SERVICE_UNAVAILABLE, "이메일 발송 설정을 확인할 수 없습니다.");
        }
    }

    @Override
    public void send(String email, EmailVerificationPurpose purpose, String code) {
        ensureConfigured();
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom(username);
        message.setTo(email);
        message.setSubject("[AI Agent Marketplace] 이메일 인증코드");
        String purposeText = purpose == EmailVerificationPurpose.SIGNUP ? "회원가입" : "비밀번호 재설정";
        message.setText("AI Agent Marketplace " + purposeText + " 인증코드는 " + code + "입니다.\n"
                + "인증코드는 발급 후 3분 동안 유효합니다.\n"
                + "본인이 요청하지 않았다면 이 메일을 무시해 주세요.");
        try {
            mailSender.send(message);
        } catch (MailAuthenticationException | MailParseException exception) {
            // 인증·메시지 형식 실패는 SMTP 접수 전 실패로 본다.
            throw new EmailDeliveryException(false);
        } catch (MailException exception) {
            // 타임아웃 등은 실제 전달 여부를 확신할 수 없다.
            throw new EmailDeliveryException(true);
        }
    }
}
