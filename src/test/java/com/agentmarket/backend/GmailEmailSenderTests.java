package com.agentmarket.backend;

import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.exception.EmailAuthException;
import com.agentmarket.backend.service.EmailCodeSecurity;
import com.agentmarket.backend.service.EmailDeliveryException;
import com.agentmarket.backend.service.GmailEmailSender;
import org.junit.jupiter.api.Test;
import org.springframework.mail.MailAuthenticationException;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

import java.security.SecureRandom;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class GmailEmailSenderTests {
    @Test
    void composesKoreanMessageWithoutConnectingToGmail() {
        JavaMailSender mail = mock(JavaMailSender.class);
        GmailEmailSender sender = new GmailEmailSender(mail, "sender@example.com", "test-app-password");
        sender.send("receiver@example.com", EmailVerificationPurpose.SIGNUP, "012345");
        var captor = org.mockito.ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mail).send(captor.capture());
        SimpleMailMessage message = captor.getValue();
        assertEquals("sender@example.com", message.getFrom());
        assertArrayEquals(new String[]{"receiver@example.com"}, message.getTo());
        assertTrue(message.getSubject().contains("AI Agent Marketplace"));
        assertTrue(message.getText().contains("회원가입"));
        assertTrue(message.getText().contains("012345"));
        assertTrue(message.getText().contains("3분"));
        assertTrue(message.getText().contains("무시"));
    }

    @Test
    void separatesDefiniteAndUncertainSmtpFailure() {
        JavaMailSender mail = mock(JavaMailSender.class);
        GmailEmailSender sender = new GmailEmailSender(mail, "sender@example.com", "test-app-password");
        doThrow(new MailAuthenticationException("auth failed"))
                .when(mail).send(any(SimpleMailMessage.class));
        assertFalse(assertThrows(EmailDeliveryException.class,
                () -> sender.send("receiver@example.com", EmailVerificationPurpose.SIGNUP, "123456"))
                .isUncertain());
        reset(mail);
        doThrow(new MailSendException("delivery unknown"))
                .when(mail).send(any(SimpleMailMessage.class));
        assertTrue(assertThrows(EmailDeliveryException.class,
                () -> sender.send("receiver@example.com", EmailVerificationPurpose.SIGNUP, "123456"))
                .isUncertain());
    }

    @Test
    void missingConfigurationFailsWithoutLeakingSecrets() {
        JavaMailSender mail = mock(JavaMailSender.class);
        GmailEmailSender sender = new GmailEmailSender(mail, "", "");
        assertThrows(EmailAuthException.class, sender::ensureConfigured);
        EmailCodeSecurity codes = new EmailCodeSecurity("short", new SecureRandom());
        EmailAuthException error = assertThrows(EmailAuthException.class, codes::ensureConfigured);
        assertFalse(error.getMessage().contains("short"));
        verifyNoInteractions(mail);
    }
}
