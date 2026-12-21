import { Feather } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColors } from "@/hooks/useColors";
import {
  CAPABILITY_SOURCE_LABELS,
  buildCapabilityInputs,
  capabilityClient,
  capabilityRequiresApproval,
  parseMcpArguments,
  supportsCapabilitiesScreen,
  type CapabilityRecord,
  type ResolveIntentOptions,
} from "@/lib/assistant/capabilities";

interface PendingApproval {
  capability: CapabilityRecord;
  inputs: Record<string, unknown>;
  mcpTool?: string;
  mcpArguments?: Record<string, unknown>;
}

export default function CapabilitiesScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<CapabilityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [intentText, setIntentText] = useState("");
  const [mcpEndpoint, setMcpEndpoint] = useState("");
  const [openApiUrl, setOpenApiUrl] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runTarget, setRunTarget] = useState<CapabilityRecord | null>(null);
  const [runValues, setRunValues] = useState<Record<string, string>>({});
  const [runTool, setRunTool] = useState("");
  const [runArguments, setRunArguments] = useState("{}");
  const [runError, setRunError] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);
  const [lastRunResult, setLastRunResult] = useState<string | null>(null);

  const supported = supportsCapabilitiesScreen(Platform.OS, Platform.Version);

  const reload = async () => {
    try {
      setItems(await capabilityClient.list());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Capabilities লোড করা যায়নি।");
    }
  };

  useEffect(() => {
    let active = true;
    if (!supported) { setLoading(false); return; }
    void capabilityClient.list().then((rows) => { if (active) setItems(rows); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Capabilities লোড করা যায়নি।"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [supported]);

  const resolveIntent = async () => {
    if (!intentText.trim() || busyId) return;
    setBusyId("intent"); setError(null); setNotice(null);
    const opts: ResolveIntentOptions = {};
    if (mcpEndpoint.trim()) opts.mcpEndpoint = mcpEndpoint.trim();
    if (openApiUrl.trim()) opts.openApiUrl = openApiUrl.trim();
    try {
      const result = await capabilityClient.resolveIntent(intentText.trim(), opts);
      setNotice(`${result.label}: ${result.capability.name}`);
      setIntentText("");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Capability তৈরি করা যায়নি।");
    } finally { setBusyId(null); }
  };

  const executeRun = async (capability: CapabilityRecord, inputs: Record<string, unknown>, approved: boolean, mcpTool?: string, mcpArguments?: Record<string, unknown>) => {
    setBusyId(capability.id); setError(null); setNotice(null); setLastRunResult(null);
    try {
      const result = mcpTool
        ? await capabilityClient.run(capability.id, inputs, approved, { mcpTool, ...(mcpArguments ? { mcpArguments } : {}) })
        : await capabilityClient.run(capability.id, inputs, approved);
      setNotice(`চালানো হয়েছে: ${capability.name} — ${CAPABILITY_SOURCE_LABELS[capability.sourceType]}`);
      // Surface server outputs / MCP tool payload so the Owner can see the answer.
      try {
        const rec = result && typeof result === "object" ? result as Record<string, unknown> : null;
        if (rec && Array.isArray(rec.outputs)) {
          const lines = (rec.outputs as { tool?: string; output?: string }[])
            .map((o) => `${o.tool ?? "step"}:\n${String(o.output ?? "").slice(0, 4000)}`)
            .filter(Boolean);
          setLastRunResult(lines.join("\n\n") || JSON.stringify(result).slice(0, 4000));
        } else if (rec && rec.result !== undefined) {
          setLastRunResult(typeof rec.result === "string" ? rec.result.slice(0, 4000) : JSON.stringify(rec.result).slice(0, 4000));
        } else if (result !== undefined && result !== null) {
          setLastRunResult(typeof result === "string" ? result.slice(0, 4000) : JSON.stringify(result).slice(0, 4000));
        }
      } catch {
        setLastRunResult(null);
      }
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Capability চালানো যায়নি।");
      setLastRunResult(null);
    } finally { setBusyId(null); }
  };

  const requestRun = (capability: CapabilityRecord, inputs: Record<string, unknown>, mcpTool?: string, mcpArguments?: Record<string, unknown>) => {
    const needsApproval = capability.sourceType === "connected" || capabilityRequiresApproval(capability);
    if (needsApproval) {
      setPendingApproval({ capability, inputs, ...(mcpTool ? { mcpTool } : {}), ...(mcpArguments ? { mcpArguments } : {}) });
      return;
    }
    void executeRun(capability, inputs, false, mcpTool, mcpArguments);
  };
