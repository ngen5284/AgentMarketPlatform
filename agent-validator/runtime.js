/**
 * [AgentMarketPlatform] 3번 파트: 정책 집행 로컬 런타임 & 워크플로우 오케스트레이터
 *
 * validator.js가 발급한 표준 패키지(agent.json Schema v2.2.0)의 정책 설정값을
 * 실제 실행 단계에서 집행(Enforce)하는 순수 ES Module (외부 의존성 0개):
 *  1. 실행 전 Kill Switch · SHA-256 무결성 · 최신 규칙 재검증(revalidatePackage)
 *  2. 로컬 시크릿 볼트(LocalSecretVault): requiredSecrets만 주입 + 로그·출력 자동 마스킹
 *  3. 순차 파이프라인(pipelineSteps) 실행 + 단계별 체크포인트 저장 & 특정 단계 재실행(retryFromCheckpoint)
 *  4. Human-in-the-Loop(HITL) 파라미터 사전 승인 & 중간 데이터 수정 개입
 *  5. 서킷 브레이커(maxConsecutiveErrors), Hard Cap(timeoutMs / maxLoops), Dry-Run & 롤백, 감사 로그
 */

import { AgentValidator } from "./validator.js";

export class LocalSecretVault {
    constructor(initialSecrets = {}) {
        this._store = new Map();
        for (const [k, v] of Object.entries(initialSecrets)) {
            this.set(k, v);
        }
    }

    set(keyName, value) {
        const key = String(keyName || "").trim();
        if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(key)) {
            throw new Error(`유효하지 않은 시크릿 키 이름입니다: '${keyName}'`);
        }
        this._store.set(key, String(value ?? ""));
    }

    has(keyName) {
        return this._store.has(String(keyName || "").trim());
    }

    delete(keyName) {
        return this._store.delete(String(keyName || "").trim());
    }

    listKeyNames() {
        return [...this._store.keys()];
    }

    /**
     * 패키지에 선언된 requiredSecrets 키만 추출해 실행 컨텍스트로 주입
     */
    resolveForAgent(requiredSecrets = []) {
        const resolved = {};
        const missing = [];
        for (const key of requiredSecrets) {
            if (this._store.has(key)) {
                resolved[key] = this._store.get(key);
            } else {
                missing.push(key);
            }
        }
        return { resolved, missing };
    }

    /**
     * 로그·출력 문자열에 실제 시크릿 값이 노출되지 않도록 자동 마스킹
     */
    maskText(text) {
        let out = String(text ?? "");
        for (const [key, val] of this._store.entries()) {
            if (val && val.length >= 4 && out.includes(val)) {
                out = out.split(val).join(`[REDACTED:${key}]`);
            }
        }
        return AgentValidator.redactPii(out);
    }
}

export class PolicyEnforcedRunner {
    constructor({ vault = new LocalSecretVault(), revocationProvider = null, toolExecutors = {} } = {}) {
        this.vault = vault;
        this.revocationProvider = revocationProvider;
        this.toolExecutors = toolExecutors;
        this.sessions = new Map();
        this.auditLogs = [];
        this._consecutiveErrors = new Map();
        this._trippedAgents = new Set();
    }

    _recordAudit(entry) {
        const safeEntry = {
            timestamp: new Date().toISOString(),
            ...entry,
            detail: entry.detail !== undefined ? this.vault.maskText(
                typeof entry.detail === "string" ? entry.detail : JSON.stringify(entry.detail)
            ) : undefined
        };
        this.auditLogs.push(safeEntry);
        return safeEntry;
    }

    async _runWithTimeout(fn, timeoutMs) {
        let timerId = null;
        const timeoutPromise = new Promise((_, reject) => {
            timerId = setTimeout(() => {
                reject(new Error(`실행 시간 상한 초과(timeoutMs=${timeoutMs}ms)`));
            }, timeoutMs);
        });
        try {
            return await Promise.race([Promise.resolve().then(fn), timeoutPromise]);
        } finally {
            if (timerId !== null) clearTimeout(timerId);
        }
    }

    /**
     * 표준 패키지(v2.2.0)를 정책 기반으로 실행
     */
    async executePackage(pkg, input, options = {}) {
        const agentId = pkg?.agent?.id || "unknown";
        const principalId = pkg?.agent?.agentIdentity?.principalId || `agent:${agentId}`;
        const sessionId = options.sessionId || `sess_${agentId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

        // 0. 서킷 브레이커 작동 여부 확인
        if (this._trippedAgents.has(agentId)) {
            const msg = `서킷 브레이커 작동 중: '${agentId}' 연속 오류 한도 초과로 실행이 차단되었습니다.`;
            this._recordAudit({ sessionId, agentId, principalId, event: "CIRCUIT_BREAKER_BLOCK", detail: msg });
            return { ok: false, status: "CIRCUIT_OPEN", sessionId, error: msg };
        }

        // 1. 실행 전 무결성 · Kill Switch · 최신 규칙 재검증
        const revOpts = this.revocationProvider
            ? await Promise.resolve(this.revocationProvider())
            : (options.revocationOptions || {});
        const reval = AgentValidator.revalidatePackage(pkg, revOpts);
        if (!reval.valid) {
            this._recordAudit({ sessionId, agentId, principalId, event: "PREFLIGHT_BLOCKED", stage: reval.stage, detail: reval.reason });
            return { ok: false, status: reval.stage, sessionId, error: reval.reason };
        }

        // 1-1. 재검증된 정규화 정책(normalizedManifest)을 단일 기준(Source of Truth)으로 강제
        const norm = reval.inspection?.structure?.normalizedManifest || {};
        if (norm.requiresConfirmation === true && pkg.agent.requiresConfirmation === false) {
            const msg = "보안 정책 불일치: 정규화 정책상 HITL 승인(requiresConfirmation=true)이 필수이나 패키지에 비활성화되어 있습니다.";
            this._recordAudit({ sessionId, agentId, principalId, event: "POLICY_TAMPERED", detail: msg });
            return { ok: false, status: "POLICY_TAMPERED", sessionId, error: msg };
        }
        const effectiveRequiresConfirmation = Boolean(norm.requiresConfirmation || pkg.agent.requiresConfirmation);
        const effectiveIdentity = norm.agentIdentity || pkg.agent.agentIdentity || {};

        // 2. 시크릿 볼트 주입 (선언된 requiredSecrets만 허용)
        const reqSecrets = Array.isArray(norm.requiredSecrets)
            ? norm.requiredSecrets
            : (Array.isArray(pkg.agent.requiredSecrets) ? pkg.agent.requiredSecrets : []);
        const { resolved: secretContext, missing: missingSecrets } = this.vault.resolveForAgent(reqSecrets);
        if (missingSecrets.length > 0 && !options.dryRun) {
            const msg = `필수 시크릿 볼트 키 누락: ${missingSecrets.join(", ")}`;
            this._recordAudit({ sessionId, agentId, principalId, event: "SECRET_MISSING", detail: msg });
            return { ok: false, status: "MISSING_SECRETS", sessionId, error: msg, missingSecrets };
        }

        const limits = norm.executionLimits || pkg.agent.executionLimits || {};
        const timeoutMs = Number.isInteger(limits.timeoutMs) ? limits.timeoutMs : 30000;
        const maxConsecutive = limits.circuitBreaker?.maxConsecutiveErrors || 3;

        // 3. 실행 단계 구성 (AGENTIC pipelineSteps 또는 단일 단계)
        const rawSteps = (norm.pipelineSteps && Array.isArray(norm.pipelineSteps) && norm.pipelineSteps.length > 0)
            ? norm.pipelineSteps
            : ((pkg.agenticBinding && Array.isArray(pkg.agenticBinding.pipelineSteps) && pkg.agenticBinding.pipelineSteps.length > 0)
                ? pkg.agenticBinding.pipelineSteps
                : null);
        const steps = rawSteps
            ? rawSteps
            : [{ type: pkg.packageType === "AGENTIC" ? "llm" : "tool", agentId, requireApproval: effectiveRequiresConfirmation }];

        const maxLoops = Number.isInteger(limits.maxLoops) ? limits.maxLoops : 5;
        if (steps.length > Math.max(maxLoops, 10)) {
            return { ok: false, status: "LIMIT_EXCEEDED", sessionId, error: "실행 단계 수가 상한을 초과했습니다." };
        }

        // 4. Dry-Run 모드: 실제 외부 호출 없이 실행 계획만 시뮬레이션 반환
        if (options.dryRun === true) {
            const plan = steps.map((s, idx) => ({
                stepIndex: idx,
                type: s.type,
                target: s.agentId || agentId,
                requiresApproval: Boolean(s.requireApproval || (idx === 0 && effectiveRequiresConfirmation))
            }));
            this._recordAudit({ sessionId, agentId, principalId, event: "DRY_RUN", detail: plan });
            return {
                ok: true,
                status: "DRY_RUN_READY",
                sessionId,
                principalId,
                artifactType: pkg.agent.artifactType || "text",
                plan
            };
        }

        const checkpoints = Array.isArray(options._seedCheckpoints) ? [...options._seedCheckpoints] : [];
        const startStep = Number.isInteger(options._startStep) ? options._startStep : 0;
        let currentData = input;
        const rollbackSnapshots = [];

        this.sessions.set(sessionId, {
            pkg,
            checkpoints,
            status: "RUNNING",
            principalId
        });

        for (let i = startStep; i < steps.length; i++) {
            const step = steps[i];
            const targetId = step.agentId || agentId;
            const needsApproval = Boolean(step.requireApproval) || (steps.length === 1 && effectiveRequiresConfirmation);

            // 5. HITL 사전 승인 및 중간 데이터 편집 개입
            if (needsApproval) {
                if (typeof options.onApprovalRequired !== "function") {
                    const msg = `단계 ${i} 실행 전 사용자 승인(HITL) 콜백이 필요합니다.`;
                    this._recordAudit({ sessionId, agentId, principalId, event: "HITL_REQUIRED_MISSING", stepIndex: i, detail: msg });
                    return { ok: false, status: "AWAITING_APPROVAL", sessionId, stepIndex: i, error: msg, checkpoints };
                }
                const decision = await options.onApprovalRequired({
                    sessionId,
                    stepIndex: i,
                    principalId,
                    scopedWorkspace: effectiveIdentity.scopedWorkspace || `sandbox/${agentId}`,
                    targetTool: targetId,
                    params: currentData
                });
                this._recordAudit({
                    sessionId,
                    agentId,
                    principalId,
                    event: decision?.approved ? "HITL_APPROVED" : "HITL_REJECTED",
                    stepIndex: i,
                    detail: { targetTool: targetId, approved: Boolean(decision?.approved) }
                });
                if (!decision || decision.approved !== true) {
                    const session = this.sessions.get(sessionId);
                    if (session) session.status = "ABORTED";
                    return {
                        ok: false,
                        status: "ABORTED_BY_USER",
                        sessionId,
                        stepIndex: i,
                        checkpoints,
                        error: "사용자가 도구 호출을 거부하여 실행을 중단했습니다."
                    };
                }
                if (decision.editedParams !== undefined) {
                    currentData = decision.editedParams;
                }
            }

            // 6. 단계 실행 (Timeout Hard Cap + Rollback Snapshot + Circuit Breaker)
            rollbackSnapshots.push({ stepIndex: i, stateBefore: currentData });
            const executor = (Object.hasOwn(this.toolExecutors, targetId) ? this.toolExecutors[targetId] : null)
                || (Object.hasOwn(this.toolExecutors, "default") ? this.toolExecutors.default : null)
                || (async (payload) => payload);

            try {
                const t0 = performance.now();
                const rawResult = await this._runWithTimeout(() => executor(currentData, {
                    step,
                    stepIndex: i,
                    principalId,
                    scopedWorkspace: effectiveIdentity.scopedWorkspace || `sandbox/${agentId}`,
                    secrets: secretContext
                }), timeoutMs);
                const durationMs = Number((performance.now() - t0).toFixed(2));

                const safeOutput = this._maskOutputDeep(rawResult);

                checkpoints[i] = {
                    stepIndex: i,
                    targetTool: targetId,
                    input: currentData,
                    output: safeOutput,
                    durationMs,
                    completedAt: new Date().toISOString()
                };
                currentData = safeOutput;
                this._consecutiveErrors.set(agentId, 0);

                this._recordAudit({
                    sessionId,
                    agentId,
                    principalId,
                    event: "STEP_COMPLETED",
                    stepIndex: i,
                    durationMs,
                    detail: { targetTool: targetId, output: safeOutput }
                });
            } catch (err) {
                const failCount = (this._consecutiveErrors.get(agentId) || 0) + 1;
                this._consecutiveErrors.set(agentId, failCount);
                if (failCount >= maxConsecutive) {
                    this._trippedAgents.add(agentId);
                }

                const rolledBackTo = rollbackSnapshots.length > 0 ? rollbackSnapshots[rollbackSnapshots.length - 1] : null;
                this._recordAudit({
                    sessionId,
                    agentId,
                    principalId,
                    event: "STEP_FAILED_ROLLBACK",
                    stepIndex: i,
                    detail: { error: err.message, consecutiveErrors: failCount, circuitTripped: this._trippedAgents.has(agentId) }
                });

                const session = this.sessions.get(sessionId);
                if (session) session.status = "FAILED";

                return {
                    ok: false,
                    status: this._trippedAgents.has(agentId) ? "CIRCUIT_OPEN" : "STEP_FAILED",
                    sessionId,
                    failedStepIndex: i,
                    error: this.vault.maskText(err.message),
                    rolledBackState: rolledBackTo?.stateBefore,
                    checkpoints
                };
            }
        }

        const session = this.sessions.get(sessionId);
        if (session) session.status = "COMPLETED";

        return {
            ok: true,
            status: "COMPLETED",
            sessionId,
            principalId,
            artifactType: pkg.agent.artifactType || "text",
            output: currentData,
            checkpoints
        };
    }

    /**
     * 체크포인트 기반 특정 단계 재실행 (Retry / Resume)
     */
    async retryFromCheckpoint(sessionId, stepIndex, overrideInput = undefined, options = {}) {
        const session = this.sessions.get(sessionId);
        if (!session) {
            return { ok: false, status: "SESSION_NOT_FOUND", error: `세션을 찾을 수 없습니다: ${sessionId}` };
        }
        const prevCheckpoints = session.checkpoints.slice(0, stepIndex);
        const resumeInput = overrideInput !== undefined
            ? overrideInput
            : (stepIndex > 0 && prevCheckpoints[stepIndex - 1] ? prevCheckpoints[stepIndex - 1].output : undefined);

        return this.executePackage(session.pkg, resumeInput, {
            ...options,
            sessionId,
            _seedCheckpoints: prevCheckpoints,
            _startStep: stepIndex
        });
    }

    _maskOutputDeep(value, depth = 0, seen = new WeakSet()) {
        if (typeof value === "string") {
            return AgentValidator.redactPii(this.vault.maskText(value));
        }
        if (depth > 20 || value === null || typeof value !== "object") {
            return value;
        }
        if (seen.has(value)) {
            return "[Circular]";
        }
        seen.add(value);
        if (Array.isArray(value)) {
            return value.map((item) => this._maskOutputDeep(item, depth + 1, seen));
        }
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            out[k] = this._maskOutputDeep(v, depth + 1, seen);
        }
        return out;
    }

    resetCircuitBreaker(agentId) {
        this._trippedAgents.delete(agentId);
        this._consecutiveErrors.set(agentId, 0);
    }
}
