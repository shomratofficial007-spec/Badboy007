import { createUpstreamAbortSignal } from "./upstreamAbort.ts";
import { handleProviderChatProxy, handleProviderModelsProxy } from "./providerProxy.ts";
import { buildDeveloperAnalysisMessages, resolveDeveloperAnalysisEngine, validateDeveloperAnalysisPayload } from "./developerAgent.ts";
import { authenticatePersonalOwner } from "./personalAuth.ts";
import { handleDeveloperDataRequest } from "./developerData.ts";
import { createAgentStorage, type D1Database } from "./agentStorage.ts";
import { getGeminiModel, transcribeAudioWithGemini } from "./geminiProvider.ts";
import { getGroqChatModel, hasGroqApiKey, rotatedGroqApiKeys, transcribeAudioWithGroq } from "./groqProvider.ts";
import { FEATURE_KNOWLEDGE_SUMMARY } from "./featureKnowledge.generated.ts";
import { BADBOY007_IDENTITY_PROMPT } from "./badboy007Identity.generated.ts";
import {
  detectSelectedLanguage,
  handleAgenticAssistantRequest,
  normalizeVoiceLanguage,
  resolveResponseLanguage,
} from "./agenticAssistant.ts";
import { handleAgentMemorySearchRequest } from "./agentMemory.ts";
import { handleIntegrationRequest, type IntegrationEnv } from "./integrationHub.ts";
import { handleAttachmentRequest } from "./attachments.ts";
import { handleTerminalJobRequest } from "./terminalJobs.ts";
import { handleGithubOAuthRequest } from "./githubOAuth.ts";
import { handleCapabilityRequest } from "./capabilities.ts";
import { buildGeminiTranscriptionInstruction, buildTranscriptionPrompt } from "./transcriptionPrompt.ts";
import { GROQ_CHAT_FALLBACK_MODELS, GROQ_CHAT_ROUTER } from "./chatModels.ts";
import { formatTemporalContextForPrompt } from "./temporalContext.ts";
import {
  BADBOY_NATIVE_PROVIDER_ID,
  isNativeEngineConfigured,
  runNativeCompletion,
  type WorkersAiBinding,
} from "./nativeEngine.ts";

// TEMPORARY STUB — full Worker entry must be restored from main.
// See commit message for the 4-line local git fix.
// This file is intentionally incomplete so CI fails loudly until restored.
export default {
  async fetch(): Promise<Response> {
    return new Response(
      JSON.stringify({
        code: "WORKER_ENTRY_INCOMPLETE",
        error: "functions/api/[[path]].ts was truncated. Restore from main: git checkout origin/main -- functions/api/[[path]].ts",
      }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  },
};
