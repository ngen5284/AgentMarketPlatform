package com.agentmarket.backend.service;

import com.agentmarket.backend.exception.AgentFileException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.UUID;
import java.util.zip.GZIPInputStream;
import java.util.zip.ZipFile;

@Service
public class AgentFileStorageService {
    public static final long MAX_FILE_SIZE = 50L * 1024 * 1024;
    private final Path storageRoot;

    public AgentFileStorageService(@Value("${agent.storage.location:./data/agent-packages}") String location) {
        this.storageRoot = Path.of(location).toAbsolutePath().normalize();
    }

    public StoredFile store(MultipartFile file) {
        if (file == null) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "Agent 파일은 필수입니다.");
        }
        if (file.isEmpty()) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "빈 Agent 파일은 업로드할 수 없습니다.");
        }
        if (file.getSize() > MAX_FILE_SIZE) {
            throw new AgentFileException(HttpStatus.PAYLOAD_TOO_LARGE, "Agent 파일은 50MB를 초과할 수 없습니다.");
        }

        String fileName = file.getOriginalFilename();
        if (fileName == null || fileName.isBlank() || fileName.length() > 255
                || fileName.contains("/") || fileName.contains("\\")
                || fileName.chars().anyMatch(c -> c < 32 || c == 127)) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "파일명이 올바르지 않습니다.");
        }
        String lowerName = fileName.toLowerCase(java.util.Locale.ROOT);
        String extension;
        if (lowerName.endsWith(".tar.gz")) {
            extension = ".tar.gz";
        } else if (lowerName.endsWith(".zip")) {
            extension = ".zip";
        } else {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "ZIP 또는 TAR.GZ 파일만 업로드할 수 있습니다.");
        }

        Path temporary = null;
        try {
            Files.createDirectories(storageRoot);
            // 서버가 만든 임시 파일에 복사한 뒤 압축 구조를 확인한다.
            temporary = Files.createTempFile(storageRoot, "upload-", ".tmp");
            long size = 0;
            try (InputStream input = file.getInputStream(); var output = Files.newOutputStream(temporary)) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    size += count;
                    if (size > MAX_FILE_SIZE) {
                        throw new AgentFileException(HttpStatus.PAYLOAD_TOO_LARGE, "Agent 파일은 50MB를 초과할 수 없습니다.");
                    }
                    output.write(buffer, 0, count);
                }
            }
            if (size == 0 || size > MAX_FILE_SIZE) {
                throw new AgentFileException(size == 0 ? HttpStatus.BAD_REQUEST : HttpStatus.PAYLOAD_TOO_LARGE,
                        size == 0 ? "빈 Agent 파일은 업로드할 수 없습니다." : "Agent 파일은 50MB를 초과할 수 없습니다.");
            }
            validateArchive(temporary, extension);

            String key = UUID.randomUUID() + extension;
            Path target = resolveKey(key);
            try {
                Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException exception) {
                Files.move(temporary, target);
            }
            temporary = null;
            return new StoredFile(key, fileName, size);
        } catch (AgentFileException exception) {
            throw exception;
        } catch (IOException exception) {
            throw new AgentFileException(HttpStatus.INTERNAL_SERVER_ERROR, "Agent 파일 저장에 실패했습니다.", exception);
        } finally {
            if (temporary != null) {
                try {
                    Files.deleteIfExists(temporary);
                } catch (IOException ignored) {
                    // 임시 파일 정리 실패는 원래 오류를 덮지 않는다.
                }
            }
        }
    }

    public Resource load(String key) {
        Path path = resolveKey(key);
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) {
            throw new AgentFileException(HttpStatus.NOT_FOUND, "다운로드할 Agent 파일이 없습니다.");
        }
        return new FileSystemResource(path);
    }

    public void delete(String key) throws IOException {
        Files.deleteIfExists(resolveKey(key));
    }

    private Path resolveKey(String key) {
        if (key == null || !key.matches("[0-9a-fA-F-]{36}(\\.zip|\\.tar\\.gz)")) {
            throw new AgentFileException(HttpStatus.NOT_FOUND, "Agent 파일 정보가 올바르지 않습니다.");
        }
        Path path = storageRoot.resolve(key).normalize();
        if (!path.startsWith(storageRoot)) {
            throw new AgentFileException(HttpStatus.NOT_FOUND, "Agent 파일 정보가 올바르지 않습니다.");
        }
        return path;
    }

    private void validateArchive(Path path, String extension) {
        try {
            if (".zip".equals(extension)) {
                try (ZipFile zip = new ZipFile(path.toFile())) {
                    if (!zip.entries().hasMoreElements()) {
                        throw new AgentFileException(HttpStatus.BAD_REQUEST, "비어 있는 ZIP 파일입니다.");
                    }
                }
            } else {
                try (InputStream input = new GZIPInputStream(Files.newInputStream(path))) {
                    byte[] header = input.readNBytes(512);
                    if (header.length != 512 || !isTarHeader(header)) {
                        throw new AgentFileException(HttpStatus.BAD_REQUEST, "올바른 TAR.GZ 파일이 아닙니다.");
                    }
                }
            }
        } catch (AgentFileException exception) {
            throw exception;
        } catch (IOException exception) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "압축파일 구조가 올바르지 않습니다.", exception);
        }
    }

    private boolean isTarHeader(byte[] header) {
        // TAR 헤더의 ustar 서명과 체크섬을 확인하며 압축을 해제하지 않는다.
        if (header[257] != 'u' || header[258] != 's' || header[259] != 't'
                || header[260] != 'a' || header[261] != 'r') {
            return false;
        }
        try {
            String octal = new String(header, 148, 8, java.nio.charset.StandardCharsets.US_ASCII).trim()
                    .replace("\0", "").trim();
            long expected = Long.parseLong(octal, 8);
            long actual = 0;
            for (int i = 0; i < header.length; i++) {
                actual += (i >= 148 && i < 156) ? 32 : Byte.toUnsignedInt(header[i]);
            }
            return expected == actual;
        } catch (NumberFormatException exception) {
            return false;
        }
    }

    public record StoredFile(String key, String originalName, long size) {
    }
}
