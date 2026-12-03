def run(task: str) -> str:
    """논문 본문 또는 초록을 입력받아 핵심 구조 요약 템플릿을 반환합니다."""
    text = (task or "").strip()
    if not text:
        return "요약할 논문 본문이나 초록을 입력해 주세요."

    lines = [line.strip() for line in text.splitlines() if line.strip()]
    preview = lines[0][:120] if lines else text[:120]
    word_count = len(text.split())

    return (
        "【논문 핵심 요약 리포트】\n"
        f"- 입력 분량: {word_count}단어\n"
        f"- 도입/핵심 문장: {preview}\n"
        "- 처리 모드: Local-First SLM / Read-Only Sandbox"
    )
