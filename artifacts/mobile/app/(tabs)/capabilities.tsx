import { Feather } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { WebView } from "react-native-webview";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/hooks/useColors";
import {
  CAPABILITY_SOURCE_LABELS,
  buildCapabilityInputs,
  capabilityClient,
  capabilityInputsFor,
  capabilityOperation,
  capabilityRequiresApproval,
  parseMcpArguments,
  supportsCapabilitiesScreen,
  type CapabilityRecord,
  type InternalSkillView,
  type ResolveIntentOptions,
  type RunCapabilityOptions,
} from "@/lib/assistant/capabilities";
import {
  extractMiniAppPreview,
  extractQueuedInternalSkillJob,
  formatInternalSkillJobResult,
  pollInternalSkillJob,
} from "@/lib/assistant/internalSkillJobs";
import { createExpoSandboxFs } from "@/lib/assistant/internalSkills/sandbox";
import { pickAndImportDocument } from "@/lib/assistant/internalSkills/deviceFiles";

interface PendingApproval {
  capability: CapabilityRecord;
  inputs: Record<string, unknown>;
  mcpTool?: string;
  mcpArguments?: Record<string, unknown>;
  authToken?: string;
  operation?: string;
}

export default function CapabilitiesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [items, setItems] = useState<CapabilityRecord[]>([]);
  const [internalSkills, setInternalSkills] = useState<InternalSkillView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [intentText, setIntentText] = useState("");
  const [mcpEndpoint, setMcpEndpoint] = useState("");
  const [openApiUrl, setOpenApiUrl] = useState("");
  const [mcpAuthToken, setMcpAuthToken] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runTarget, setRunTarget] = useState<CapabilityRecord | null>(null);
  const [runValues, setRunValues] = useState<Record<string, string>>({});
  const [runTool, setRunTool] = useState("");
  const [runOperation, setRunOperation] = useState("");
  const [runArguments, setRunArguments] = useState("{}");
  const [runAuthToken, setRunAuthToken] = useState("");
  const [runError, setRunError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [lastRunResult, setLastRunResult] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; html: string; truncated: boolean } | null>(null);
  const [importing, setImporting] = useState(false);
  const mountedRef = useRef(true);
  const runGenerationRef = useRef(0);

  const supported = supportsCapabilitiesScreen(Platform.OS, Platform.Version);

  const loadInternalSkills = async (): Promise<InternalSkillView[]> => {
    if (typeof capabilityClient.listInternalSkills !== "function") return [];
    return capabilityClient.listInternalSkills();
  };

  const reload = async () => {
    try {
      const [rows, skills] = await Promise.all([capabilityClient.list(), loadInternalSkills()]);
      setItems(rows);
      setInternalSkills(Array.isArray(skills) ? skills : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Capabilities লোড করা যায়নি।");
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      runGenerationRef.current += 1;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (!supported) { setLoading(false); return; }
    void Promise.all([capabilityClient.list(), loadInternalSkills()])
      .then(([rows, skills]) => {
        if (!active) return;
        setItems(rows);
        setInternalSkills(Array.isArray(skills) ? skills : []);
      })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Capabilities লোড করা যায়নি।"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [supported]);

  const onToggleInternalSkill = async (skill: InternalSkillView) => {
    if (busyId) return;
    setBusyId(`internal:${skill.id}`); setError(null); setNotice(null);
    try {
      if (typeof capabilityClient.toggleInternalSkill !== "function") {
        throw new Error("Internal skill toggle API unavailable.");
      }
      const updated = await capabilityClient.toggleInternalSkill(skill.id, !skill.enabled);
      setInternalSkills((rows) => rows.map((row) => (row.id === updated.id ? updated : row)));
      setNotice(`${updated.name}: ${updated.enabled ? "চালু" : "বন্ধ"}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Internal skill আপডেট করা যায়নি।");
    } finally {
      setBusyId(null);
    }
  };

  const onImportDocument = async () => {
    if (importing) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const fs = createExpoSandboxFs();
      const imported = await pickAndImportDocument(fs);
      if (!mountedRef.current) return;
      if (!imported) {
        setNotice("ডকুমেন্ট নির্বাচন বাতিল হয়েছে।");
        return;
      }
      let path = "imports/";
      let size = 0;
      try {
        const parsed = JSON.parse(imported) as { path?: unknown; size?: unknown };
        if (typeof parsed.path === "string") path = parsed.path;
        if (typeof parsed.size === "number") size = parsed.size;
      } catch {
        // Keep the generic notice if the result is not JSON.
      }
      setNotice(`ডিভাইস ফাইলে ইমপোর্ট হয়েছে: ${path} (${size} বাইট)`);
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : "ডকুমেন্ট ইমপোর্ট করা যায়নি।");
      }
    } finally {
      if (mountedRef.current) setImporting(false);
    }
  };

  const resolveIntent = async () => {
    if (!intentText.trim() || busyId) return;
    setBusyId("intent"); setError(null); setNotice(null);
    const opts: ResolveIntentOptions = {};
    if (mcpEndpoint.trim()) opts.mcpEndpoint = mcpEndpoint.trim();
    if (openApiUrl.trim()) opts.openApiUrl = openApiUrl.trim();
    if (mcpAuthToken.trim()) opts.authToken = mcpAuthToken.trim();
    try {
      const result = await capabilityClient.resolveIntent(intentText.trim(), opts);
      setNotice(`${result.label}: ${result.capability.name}`);
      setIntentText("");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Capability তৈরি করা যায়নি।");
    } finally {
      // Provider token is per-request only: always drop it from memory, even
      // when connecting fails, so it is never reused against a different server.
      setMcpAuthToken("");
      setBusyId(null);
    }
  };

  const showPreviewIfAny = (tool: string, raw: unknown, fallbackName: string) => {
    let text: string | null = null;
    if (typeof raw === "string") {
      text = raw;
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const record = raw as Record<string, unknown>;
      if (typeof record.previewHtml === "string") {
        const previewResult = extractMiniAppPreview({
          tool: tool || "mini_app_run",
          result: JSON.stringify(record),
        });
        if (previewResult) {
          const name = typeof record.name === "string" && record.name.trim() ? record.name : fallbackName;
          setPreview({ name, html: previewResult.previewHtml, truncated: previewResult.previewTruncated });
          return;
        }
      }
    }
    if (!text) return;
    const previewResult = extractMiniAppPreview({ tool: tool || "mini_app_run", result: text });
    if (!previewResult) return;
    let name = fallbackName;
    try {
      const parsed = JSON.parse(text) as { name?: unknown };
      if (typeof parsed.name === "string" && parsed.name.trim()) name = parsed.name;
    } catch {
      // Keep the fallback name.
    }
    setPreview({ name, html: previewResult.previewHtml, truncated: previewResult.previewTruncated });
  };

  const executeRun = async (
    capability: CapabilityRecord,
    inputs: Record<string, unknown>,
    approved: boolean,
    mcpTool?: string,
    mcpArguments?: Record<string, unknown>,
    authToken?: string,
    operation?: string,
  ) => {
    const runId = runGenerationRef.current + 1;
    runGenerationRef.current = runId;
    const isCurrent = () => mountedRef.current && runGenerationRef.current === runId;
    setBusyId(capability.id); setError(null); setNotice(null); setLastRunResult(null);
    try {
      const options: RunCapabilityOptions = {
        ...(mcpTool ? { mcpTool } : {}),
        ...(mcpArguments ? { mcpArguments } : {}),
        ...(authToken ? { authToken } : {}),
        ...(operation ? { operation } : {}),
      };
      const result = Object.keys(options).length > 0
        ? await capabilityClient.run(capability.id, inputs, approved, options)
        : await capabilityClient.run(capability.id, inputs, approved);
      if (!isCurrent()) return;

      const queued = extractQueuedInternalSkillJob(result);
      if (queued) {
        const jobClient = capabilityClient as typeof capabilityClient & {
          getInternalSkillJob?: typeof capabilityClient.getInternalSkillJob;
        };
        if (typeof jobClient.getInternalSkillJob !== "function") {
          setNotice(`ডিভাইস কাজ কিউ হয়েছে: ${queued.tool} (${queued.jobId})`);
          setLastRunResult(JSON.stringify(queued, null, 2));
          return;
        }
        setNotice(`ডিভাইসে কাজ চলছে: ${queued.tool} — চূড়ান্ত ফলের অপেক্ষা করা হচ্ছে…`);
        setLastRunResult("ডিভাইসের চূড়ান্ত ফলের অপেক্ষায়…");
        const job = await pollInternalSkillJob(queued.jobId, {
          getJob: (jobId) => jobClient.getInternalSkillJob!(jobId),
          intervalMs: 1000,
          timeoutMs: 90_000,
          shouldStop: () => !isCurrent(),
        });
        if (!isCurrent()) return;
        const formatted = formatInternalSkillJobResult(job);
        if (job.status === "failed") {
          setError(formatted || "ডিভাইস কাজ ব্যর্থ হয়েছে।");
          setLastRunResult(formatted || null);
          setNotice(`ডিভাইস কাজ ব্যর্থ: ${capability.name}`);
        } else {
          setLastRunResult(formatted ? formatted.slice(0, 8000) : null);
          setNotice(`ডিভাইস কাজ সম্পন্ন: ${capability.name}`);
          if (job.tool === "mini_app_run") {
            const appName = typeof job.args?.name === "string" ? job.args.name : capability.name;
            showPreviewIfAny(job.tool, job.result, appName);
          }
        }
        if (!isCurrent()) return;
        await reload();
        return;
      }

      setNotice(`চালানো হয়েছে: ${capability.name} — ${CAPABILITY_SOURCE_LABELS[capability.sourceType]}`);
      try {
        const rec = result && typeof result === "object" ? result as Record<string, unknown> : null;
        if (rec && Array.isArray(rec.outputs)) {
          const outputs = rec.outputs as { tool?: string; output?: string }[];
          const lines = outputs
            .map((o) => `${o.tool ?? "step"}:\n${String(o.output ?? "").slice(0, 4000)}`)
            .filter(Boolean);
          setLastRunResult(lines.join("\n\n") || JSON.stringify(result).slice(0, 4000));
          for (const entry of outputs) {
            if (typeof entry.tool === "string" && entry.tool === "mini_app_run" && typeof entry.output === "string") {
              showPreviewIfAny(entry.tool, entry.output, capability.name);
            }
          }
        } else if (rec && rec.output !== undefined) {
          setLastRunResult(typeof rec.output === "string" ? rec.output.slice(0, 4000) : JSON.stringify(rec.output).slice(0, 4000));
          if (typeof rec.output === "string") showPreviewIfAny("mini_app_run", rec.output, capability.name);
        } else if (rec && rec.result !== undefined) {
          setLastRunResult(typeof rec.result === "string" ? rec.result.slice(0, 4000) : JSON.stringify(rec.result).slice(0, 4000));
          if (typeof rec.result === "string") showPreviewIfAny("mini_app_run", rec.result, capability.name);
        } else if (result !== undefined && result !== null) {
          setLastRunResult(typeof result === "string" ? result.slice(0, 4000) : JSON.stringify(result).slice(0, 4000));
        }
      } catch {
        setLastRunResult(null);
      }
      if (!isCurrent()) return;
      await reload();
    } catch (cause) {
      if (!isCurrent()) return;
      setError(cause instanceof Error ? cause.message : "Capability চালানো যায়নি।");
      setLastRunResult(null);
    } finally {
      if (isCurrent()) setBusyId(null);
    }
  };

  const requestRun = (
    capability: CapabilityRecord,
    inputs: Record<string, unknown>,
    mcpTool?: string,
    mcpArguments?: Record<string, unknown>,
    authToken?: string,
    operation?: string,
  ) => {
    const needsApproval = capabilityRequiresApproval(capability, operation);
    if (needsApproval) {
      setPendingApproval({
        capability,
        inputs,
        ...(mcpTool ? { mcpTool } : {}),
        ...(mcpArguments ? { mcpArguments } : {}),
        ...(authToken ? { authToken } : {}),
        ...(operation ? { operation } : {}),
      });
      return;
    }
    void executeRun(capability, inputs, false, mcpTool, mcpArguments, authToken, operation);
  };

  const onRunPress = (capability: CapabilityRecord) => {
    setRunError(null);
    setRunAuthToken("");
    if (capability.sourceType === "connected") {
      const tools = capability.spec?.tools ?? [];
      if (tools.length === 0) {
        setError("এই connected capability-তে কোনো MCP টুল রেকর্ড নেই।");
        return;
      }
      setRunTool(tools[0].name);
      setRunArguments("{}");
      setRunValues({});
      setRunTarget(capability);
      return;
    }
    const operations = capability.spec?.operations ?? [];
    if (operations.length > 0) {
      setRunOperation(operations[0].id);
      setRunValues({});
      setRunTarget(capability);
      return;
    }
    if ((capability.spec?.inputs ?? []).length > 0) {
      setRunValues({});
      setRunTarget(capability);
      return;
    }
    requestRun(capability, {});
  };

  const confirmRun = () => {
    if (!runTarget) return;
    try {
      if (runTarget.sourceType === "connected") {
        if (!runTool) throw new Error("MCP টুল নির্বাচন করুন।");
        const args = parseMcpArguments(runArguments);
        const token = runAuthToken.trim() || undefined;
        const target = runTarget;
        const tool = runTool;
        setRunTarget(null);
        setRunAuthToken("");
        requestRun(target, {}, tool, args, token);
        return;
      }
      const operations = runTarget.spec?.operations ?? [];
      let operationId: string | undefined;
      if (operations.length > 0) {
        if (!runOperation || !operations.some((operation) => operation.id === runOperation)) {
          throw new Error(runTarget.sourceType === "internal" ? "Internal অপারেশন নির্বাচন করুন।" : "OpenAPI অপারেশন নির্বাচন করুন।");
        }
        operationId = runOperation;
      }
      const inputs = buildCapabilityInputs(runTarget, runValues, operationId);
      const target = runTarget;
      setRunTarget(null);
      setRunValues({});
      requestRun(target, inputs, undefined, undefined, undefined, operationId);
    } catch (cause) {
      setRunError(cause instanceof Error ? cause.message : "ইনপুট ঠিক নয়।");
    }
  };

  const onDelete = async (capability: CapabilityRecord) => {
    setBusyId(capability.id); setError(null);
    try {
      await capabilityClient.remove(capability.id);
      setItems((rows) => rows.filter((row) => row.id !== capability.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "মুছে ফেলা যায়নি।");
    } finally { setBusyId(null); }
  };

  if (!supported) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <Text style={[styles.meta, { color: colors.foreground }]}>এই ডিভাইসের Android সংস্করণে Capabilities স্ক্রিনটি সমর্থিত নয়।</Text>
      </View>
    );
  }

  const runInputs = runTarget ? capabilityInputsFor(runTarget, runOperation || undefined) : [];
  const runTools = runTarget?.spec?.tools ?? [];
  const runOperations = runTarget?.spec?.operations ?? [];
  const pendingOperation = pendingApproval?.operation && pendingApproval.capability
    ? capabilityOperation(pendingApproval.capability, pendingApproval.operation)
    : undefined;
  // Keep the dialog within the visible viewport (which shrinks when the
  // Android keyboard opens) so the tool list scrolls and actions stay reachable.
  const modalMaxHeight = Math.max(220, windowHeight - Math.max(insets.top, 0) - Math.max(insets.bottom, 0) - 48);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 12, paddingBottom: Math.max(insets.bottom, 20) + 24 }]}>
      <Text style={[styles.eyebrow, { color: colors.primary }]}>UNIVERSAL CAPABILITY LAYER</Text>
      <Text style={[styles.title, { color: colors.foreground }]}>Capabilities</Text>
      <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
        “GitHub MCP কানেক্ট করে কাজ করো” বা “Stripe plugin যোগ করে…” বললে Badboy MCP বা OpenAPI adapter চেষ্টা করবে। ১২টি ক্যাটাগরির জন্য Badboy-র নিজস্ব Internal skill আগে থেকেই আছে; কার্যকর কিছু না পেলে কিছু সংরক্ষণ না করে কারণ জানাবে।
      </Text>

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>নতুন capability</Text>
        <TextInput
          value={intentText}
          onChangeText={setIntentText}
          placeholder="যেমন: GitHub MCP কানেক্ট করে issues দেখো"
          placeholderTextColor={colors.mutedForeground}
          style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
          accessibilityLabel="Capability intent"
        />
        <TextInput
          value={mcpEndpoint}
          onChangeText={setMcpEndpoint}
          placeholder="MCP Server URL (ঐচ্ছিক — Streamable HTTP)"
          placeholderTextColor={colors.mutedForeground}
          autoCapitalize="none"
          style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
          accessibilityLabel="MCP server endpoint"
        />
        <TextInput
          value={openApiUrl}
          onChangeText={setOpenApiUrl}
          placeholder="OpenAPI / Swagger JSON URL (ঐচ্ছিক — Adapter)"
          placeholderTextColor={colors.mutedForeground}
          autoCapitalize="none"
          style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
          accessibilityLabel="OpenAPI document URL"
        />
        <TextInput
          value={mcpAuthToken}
          onChangeText={setMcpAuthToken}
          placeholder="MCP Bearer token (ঐচ্ছিক — শুধু এই অনুরোধে, সংরক্ষণ হয় না)"
          placeholderTextColor={colors.mutedForeground}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
          accessibilityLabel="MCP Bearer token"
        />
        <Pressable onPress={() => void resolveIntent()} disabled={busyId !== null || !intentText.trim()} style={[styles.primaryButton, { backgroundColor: colors.primary }]} accessibilityLabel="Capability তৈরি করুন">
          <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }]}>{busyId === "intent" ? "তৈরি হচ্ছে…" : "Connect / তৈরি করুন"}</Text>
        </Pressable>
      </View>

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Internal skills ({internalSkills.length})</Text>
        <Text style={[styles.meta, { color: colors.mutedForeground }]}>
          Badboy-র প্রথম পক্ষের skill — external MCP ছাড়াই Universal Capability Layer-এ যুক্ত। Toggle করলে Owner & user-এর জন্য এটি বন্ধ/চালু হবে।
        </Text>
        <Text style={[styles.meta, { color: colors.mutedForeground }]}>
          ফাইল ব্যবস্থাপনা skill-এর জন্য ডিভাইস থেকে নির্বাচিত ডকুমেন্ট অ্যাপ-প্রাইভেট sandbox-এর imports/ ফোল্ডারে কপি করুন।
        </Text>
        <Pressable
          onPress={() => void onImportDocument()}
          disabled={importing}
          style={[styles.primaryButton, { backgroundColor: colors.primary }]}
          accessibilityLabel="ডিভাইস ফাইল ইমপোর্ট"
        >
          <Text style={[styles.primaryButtonText, { color: colors.primaryForeground }]}>
            {importing ? "ইমপোর্ট হচ্ছে…" : "ডিভাইস ফাইল ইমপোর্ট"}
          </Text>
        </Pressable>
        {internalSkills.map((skill) => (
          <View key={skill.id} style={[styles.row, { borderTopColor: colors.border }]}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={[styles.rowName, { color: colors.foreground }]}>{skill.name} · {skill.nameBn}</Text>
              <Text style={[styles.meta, { color: colors.primary }]}>
                {skill.id} · {skill.risk} · {skill.enabled ? "চালু" : "বন্ধ"}
              </Text>
              <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                {skill.requiresApproval ? "Owner & user নিশ্চয়ায়ন লাগবে" : "Read-only — Owner & user নিশ্চয়ায়ন ছাড়াই চলবে"}
              </Text>
              <Text style={[styles.meta, { color: skill.configured ? colors.mutedForeground : colors.primary }]}>
                {skill.configured ? "Configured" : `Not configured${skill.unconfiguredReason ? ` — ${skill.unconfiguredReason}` : ""}`}
              </Text>
              <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                {skill.tools.length} টি টুল
              </Text>
            </View>
            <Pressable
              onPress={() => void onToggleInternalSkill(skill)}
              disabled={busyId !== null}
              style={[styles.smallButton, { backgroundColor: colors.secondary }]}
              accessibilityLabel={`Toggle internal skill ${skill.id}`}
            >
              <Text style={[styles.smallButtonText, { color: colors.foreground }]}>{skill.enabled ? "বন্ধ করুন" : "চালু করুন"}</Text>
            </Pressable>
          </View>
        ))}
      </View>

      <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.foreground }]}>সংরক্ষিত capabilities ({items.length})</Text>
        {loading ? <ActivityIndicator color={colors.primary} /> : null}
        {!loading && items.length === 0 ? (
          <Text style={[styles.meta, { color: colors.mutedForeground }]}>এখনো কোনো capability নেই। উপরে লিখে প্রথমটি তৈরি করুন।</Text>
        ) : null}
        {items.map((capability) => (
          <View key={capability.id} style={[styles.row, { borderTopColor: colors.border }]}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.rowName, { color: colors.foreground }]}>{capability.name}</Text>
              <Text style={[styles.meta, { color: colors.primary }]}>{CAPABILITY_SOURCE_LABELS[capability.sourceType]}</Text>
              <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                {capability.sourceType === "connected"
                  ? "MCP টুল কল Owner & user নিশ্চয়ায়নের পরই চলবে"
                  : capabilityRequiresApproval(capability)
                    ? "চালালে Owner & user নিশ্চয়ায়ন লাগবে"
                    : "শুধু পড়ার কাজ — নিশ্চয়ায়ন ছাড়াই চলবে"}
              </Text>
            </View>
            <Pressable onPress={() => onRunPress(capability)} disabled={busyId !== null} style={[styles.smallButton, { backgroundColor: colors.secondary }]} accessibilityLabel={`Run ${capability.name}`}>
              <Text style={[styles.smallButtonText, { color: colors.foreground }]}>Run</Text>
            </Pressable>
            <Pressable onPress={() => void onDelete(capability)} disabled={busyId !== null} style={[styles.smallButton, { backgroundColor: colors.secondary }]} accessibilityLabel={`Delete ${capability.name}`}>
              <Feather name="trash-2" size={14} color={colors.foreground} />
            </Pressable>
          </View>
        ))}
      </View>

      {notice ? <Text style={[styles.meta, { color: colors.primary }]}>{notice}</Text> : null}
      {error ? <Text style={[styles.meta, { color: colors.primary }]}>{error}</Text> : null}
      {lastRunResult ? (
        <View style={[styles.card, { borderColor: colors.border, backgroundColor: colors.card, marginBottom: 12 }]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>রান ফলাফল</Text>
          <Text style={[styles.meta, { color: colors.text }]} selectable>{lastRunResult}</Text>
        </View>
      ) : null}

      <Modal visible={runTarget !== null} transparent animationType="fade" onRequestClose={() => { setRunTarget(null); setRunAuthToken(""); }}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border, maxHeight: modalMaxHeight }]}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>চালান: {runTarget?.name}</Text>
            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={{ gap: 8 }}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              accessibilityLabel={runTarget?.sourceType === "connected"
                ? "MCP টুল তালিকা"
                : runTarget?.sourceType === "internal"
                  ? "Internal অপারেশন ও ইনপুট তালিকা"
                  : "OpenAPI অপারেশন ও ইনপুট তালিকা"}
            >
              {runTarget?.sourceType === "connected" ? (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.meta, { color: colors.mutedForeground }]}>MCP টুল নির্বাচন করুন (Owner & user নিশ্চয়ায়ন লাগবে):</Text>
                  {runTools.map((tool) => (
                    <Pressable
                      key={tool.name}
                      onPress={() => setRunTool(tool.name)}
                      style={[styles.toolRow, { borderColor: runTool === tool.name ? colors.primary : colors.border }]}
                      accessibilityLabel={`টুল ${tool.name}`}
                    >
                      <Text style={[styles.rowName, { color: colors.foreground }]}>{runTool === tool.name ? "● " : "○ "}{tool.name}</Text>
                      {tool.description ? <Text style={[styles.meta, { color: colors.mutedForeground }]}>{tool.description}</Text> : null}
                    </Pressable>
                  ))}
                  <TextInput
                    value={runArguments}
                    onChangeText={setRunArguments}
                    placeholder='Tool arguments (JSON object), যেমন {"title": "Bug"}'
                    placeholderTextColor={colors.mutedForeground}
                    autoCapitalize="none"
                    autoCorrect={false}
                    multiline
                    style={[styles.input, { color: colors.foreground, borderColor: colors.border, minHeight: 72, textAlignVertical: "top" }]}
                    accessibilityLabel="MCP arguments (JSON)"
                  />
                  <TextInput
                    value={runAuthToken}
                    onChangeText={setRunAuthToken}
                    placeholder="MCP Bearer token (ঐচ্ছিক — শুধু এই রানের জন্য)"
                    placeholderTextColor={colors.mutedForeground}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry
                    style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
                    accessibilityLabel="MCP run token"
                  />
                </View>
              ) : (
                <View style={{ gap: 8 }}>
                  {runOperations.length > 0 ? (
                    <>
                      <Text style={[styles.meta, { color: colors.mutedForeground }]}>
                        {runTarget?.sourceType === "internal"
                          ? "Internal অপারেশন নির্বাচন করুন (শুধু নির্বাচিতটি চলবে):"
                          : "OpenAPI অপারেশন নির্বাচন করুন (শুধু নির্বাচিতটি চালবে):"}
                      </Text>
                      {runOperations.map((operation) => (
                        <Pressable
                          key={operation.id}
                          onPress={() => { setRunOperation(operation.id); setRunValues({}); setRunError(null); }}
                          style={[styles.toolRow, { borderColor: runOperation === operation.id ? colors.primary : colors.border }]}
                          accessibilityLabel={`অপারেশন ${operation.label ?? operation.id}`}
                        >
                          <Text style={[styles.rowName, { color: colors.foreground }]}>
                            {runOperation === operation.id ? "● " : "○ "}{operation.label ?? `${operation.method} ${operation.id}`}
                          </Text>
                          <Text style={[styles.meta, { color: colors.mutedForeground }]}>{operation.method} {operation.target}</Text>
                        </Pressable>
                      ))}
                    </>
                  ) : null}
                  {runInputs.map((input) => (
                    <TextInput
                      key={input.name}
                      value={runValues[input.name] ?? ""}
                      onChangeText={(text) => setRunValues((prev) => ({ ...prev, [input.name]: text }))}
                      placeholder={`${input.name} (${input.type}${input.required ? ", আবশ্যক" : ", ঐচ্ছিক"})`}
                      placeholderTextColor={colors.mutedForeground}
                      autoCapitalize="none"
                      keyboardType={input.type === "number" ? "numeric" : "default"}
                      style={[styles.input, { color: colors.foreground, borderColor: colors.border }]}
                      accessibilityLabel={`Input ${input.name}`}
                    />
                  ))}
                </View>
              )}
              {runError ? <Text style={[styles.meta, { color: colors.primary }]}>{runError}</Text> : null}
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable onPress={() => { setRunTarget(null); setRunAuthToken(""); }} style={[styles.smallButton, { backgroundColor: colors.secondary }]} accessibilityLabel="রান বাতিল করুন">
                <Text style={[styles.smallButtonText, { color: colors.foreground }]}>বাতিল</Text>
              </Pressable>
              <Pressable onPress={confirmRun} style={[styles.smallButton, { backgroundColor: colors.primary }]} accessibilityLabel="চালান নিশ্চিত করুন">
                <Text style={[styles.smallButtonText, { color: colors.primaryForeground }]}>পরবর্তী</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={pendingApproval !== null} transparent animationType="fade" onRequestClose={() => setPendingApproval(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>Owner & user নিশ্চয়ায়ন প্রয়োজন</Text>
            <Text style={[styles.meta, { color: colors.mutedForeground }]}>
              {`“${pendingApproval?.capability.name ?? ""}”${pendingApproval?.mcpTool
                ? ` → ${pendingApproval.mcpTool}`
                : pendingOperation
                  ? ` → ${pendingOperation.method} ${pendingOperation.target}`
                  : ""} চালালে পার্শ্বপ্রতিক্রিয়াযুক্ত কাজ (লেখা/পাঠানো ইত্যাদি) হতে পারে। নিশ্চিত হলেই এগিয়ে যান।`}
            </Text>
            <View style={styles.modalActions}>
              <Pressable onPress={() => setPendingApproval(null)} style={[styles.smallButton, { backgroundColor: colors.secondary }]} accessibilityLabel="বাতিল করুন">
                <Text style={[styles.smallButtonText, { color: colors.foreground }]}>বাতিল</Text>
              </Pressable>
              <Pressable
                onPress={() => { const target = pendingApproval; setPendingApproval(null); if (target) void executeRun(target.capability, target.inputs, true, target.mcpTool, target.mcpArguments, target.authToken, target.operation); }}
                style={[styles.smallButton, { backgroundColor: colors.primary }]}
                accessibilityLabel="নিশ্চয়ায়ন করে চালান"
              >
                <Text style={[styles.smallButtonText, { color: colors.primaryForeground }]}>নিশ্চয়ায়ন করে চালান</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={preview !== null} transparent animationType="fade" onRequestClose={() => setPreview(null)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border, maxHeight: modalMaxHeight }]}>
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              মিনি-অ্যাপ প্রিভিউ{preview?.name ? `: ${preview.name}` : ""}
            </Text>
            {preview?.truncated ? (
              <Text style={[styles.meta, { color: colors.primary }]}>
                প্রিভিউ HTML আকারসীমার কারণে সংক্ষিপ্ত করা হয়েছে; পূর্ণ ফাইল sandbox-এ সংরক্ষিত আছে।
              </Text>
            ) : null}
            {preview ? (
              <View style={styles.previewFrame}>
                <WebView
                  source={{ html: preview.html }}
                  style={styles.previewWebView}
                  originWhitelist={["*"]}
                  javaScriptEnabled
                  domStorageEnabled={false}
                  allowFileAccess={false}
                  allowFileAccessFromFileURLs={false}
                  allowUniversalAccessFromFileURLs={false}
                  mixedContentMode="never"
                  setSupportMultipleWindows={false}
                  onShouldStartLoadWithRequest={(request) => {
                    const url = request.url ?? "";
                    return url === "about:blank" || url.startsWith("about:blank#") || url.startsWith("about:blank?");
                  }}
                />
              </View>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable onPress={() => setPreview(null)} style={[styles.smallButton, { backgroundColor: colors.secondary }]} accessibilityLabel="প্রিভিউ বন্ধ করুন">
                <Text style={[styles.smallButtonText, { color: colors.foreground }]}>বন্ধ করুন</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  eyebrow: { fontSize: 11, fontWeight: "800", letterSpacing: 0.9 },
  title: { fontSize: 26, fontWeight: "800", marginTop: 4 },
  subtitle: { fontSize: 13, lineHeight: 20, marginTop: 6, marginBottom: 12 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10, marginTop: 12 },
  sectionTitle: { fontSize: 16, fontWeight: "800" },
  cardTitle: { fontSize: 13, fontWeight: "700" },
  meta: { fontSize: 12, lineHeight: 18 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 13 },
  primaryButton: { borderRadius: 12, paddingVertical: 11, alignItems: "center" },
  primaryButtonText: { fontSize: 13, fontWeight: "800" },
  row: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 12, borderTopWidth: 1 },
  rowName: { fontSize: 14, fontWeight: "800" },
  smallButton: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  smallButtonText: { fontSize: 12, fontWeight: "700" },
  toolRow: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", padding: 24 },
  modalCard: { width: "100%", borderWidth: 1, borderRadius: 16, padding: 16, gap: 10 },
  modalScroll: { flexShrink: 1 },
  modalActions: { flexDirection: "row", gap: 8, justifyContent: "flex-end", marginTop: 6 },
  previewFrame: { flexShrink: 1, minHeight: 220, borderRadius: 12, overflow: "hidden", borderWidth: 1, borderColor: "#333" },
  previewWebView: { flex: 1, backgroundColor: "transparent" },
});
