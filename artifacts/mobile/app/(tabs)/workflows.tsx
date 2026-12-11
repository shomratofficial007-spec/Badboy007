import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAssistant } from "@/context/AssistantContext";
import { useColors } from "@/hooks/useColors";
import { IntegrationStatusCard } from "@/components/workflows/IntegrationStatusCard";
import { ReadOnlyIntegrationCard } from "@/components/workflows/ReadOnlyIntegrationCard";
import { WorkflowBuilderCard } from "@/components/workflows/WorkflowBuilderCard";
import { WorkflowList } from "@/components/workflows/WorkflowList";
import { getCalendarEvents, getDiscordMessages, getHomeAssistantStates, getIntegrationStatus, getSlackMessages, searchWebResearch, streamReply, type AssistantIntegrationStatus, type CalendarEvent, type DiscordMessage, type HomeAssistantState, type SlackMessage } from "@/lib/assistant/api";
import { executePersonalWorkflow, type WorkflowAdapters } from "@/lib/assistant/workflowEngine";
import { workflowNeedsOwnerApproval, type PersonalWorkflow, type WorkflowAction, type WorkflowStep } from "@/lib/assistant/workflowBuilder";
import { resolveOfflineCapability } from "@/lib/assistant/offlineCapability";
import { deletePersonalWorkflow, loadPersonalWorkflows, savePersonalWorkflow } from "@/lib/assistant/workflowStorage";
import { openCalendarDraft, scheduleLocalReminder } from "@/lib/assistant/deviceControl";
import { sendTelegramMessage } from "@/lib/assistant/telegram";

export default function WorkflowsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { settings } = useAssistant();
  const offlineCapability = resolveOfflineCapability({ platform: Platform.OS, modelInstalled: false, runtimeReady: false });
  const [workflows, setWorkflows] = useState<PersonalWorkflow[]>([]);
  const [name, setName] = useState("");
  const [draftSteps, setDraftSteps] = useState<WorkflowStep[]>([]);
  const [stepAction, setStepAction] = useState<WorkflowAction>("research.search");
  const [stepInput, setStepInput] = useState("");
  const [reminderAt, setReminderAt] = useState("");
  const [calendarStart, setCalendarStart] = useState("");
  const [calendarEnd, setCalendarEnd] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<string>("");
  const [integrationStatus, setIntegrationStatus] = useState<AssistantIntegrationStatus | null>(null);
  const [integrationStatusError, setIntegrationStatusError] = useState<string | null>(null);
  const [discordChannel, setDiscordChannel] = useState("");
  const [discordMessages, setDiscordMessages] = useState<DiscordMessage[]>([]);
  const [slackChannel, setSlackChannel] = useState("");
  const [slackMessages, setSlackMessages] = useState<SlackMessage[]>([]);
  const [slackBusy, setSlackBusy] = useState(false);
  const [homeAssistantStates, setHomeAssistantStates] = useState<HomeAssistantState[]>([]);
  const [homeAssistantBusy, setHomeAssistantBusy] = useState(false);
  const [discordBusy, setDiscordBusy] = useState(false);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [calendarBusy, setCalendarBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void loadPersonalWorkflows().then((items) => {
      if (active) setWorkflows(items);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Workflow data could not be loaded.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void getIntegrationStatus().then((status) => {
      if (active) {
        setIntegrationStatus(status);
        setIntegrationStatusError(null);
      }
    }).catch((cause) => {
      if (active) {
        // Shown inside the Integration Status card (statusError prop), so do
        // not also raise the shared top error for this load — that would
        // duplicate the same message in two places.
        setIntegrationStatusError(cause instanceof Error ? cause.message : "Integration status could not be loaded.");
      }
    });
    return () => { active = false; };
  }, []);

  const loadCalendarEvents = async () => {
    setCalendarBusy(true);
    setError(null);
    try {
      setCalendarEvents(await getCalendarEvents());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Calendar events could not be loaded.");
    } finally {
      setCalendarBusy(false);
    }
  };

  const loadHomeAssistantStates = async () => {
    setHomeAssistantBusy(true);
    setError(null);
    try {
      setHomeAssistantStates(await getHomeAssistantStates());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Home Assistant states could not be loaded.");
    } finally {
      setHomeAssistantBusy(false);
    }
  };

  const loadSlackHistory = async () => {
    setSlackBusy(true);
    setError(null);
    try {
      setSlackMessages(await getSlackMessages(slackChannel));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Slack history could not be loaded.");
    } finally {
      setSlackBusy(false);
    }
  };

  const loadDiscordHistory = async () => {
    setDiscordBusy(true);
    setError(null);
    try {
      const messages = await getDiscordMessages(discordChannel);
      setDiscordMessages(messages);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Discord history could not be loaded.");
    } finally {
      setDiscordBusy(false);
    }
  };

  const addDraftStep = () => {
    const value = stepInput.trim();
    if (!value || draftSteps.length >= 8) return;
    const id = `step-${Date.now().toString(36)}-${draftSteps.length}`;
    let input: Record<string, string>;
    if (stepAction === "assistant.ask") input = { prompt: value };
    else if (stepAction === "research.search") input = { query: value };
    else if (stepAction === "reminder.create") {
      if (!Number.isFinite(Date.parse(reminderAt))) {
        setError("Reminder-এর জন্য সঠিক date/time দিন।");
        return;
      }
      input = { title: value, at: new Date(reminderAt).toISOString() };
    } else if (stepAction === "calendar.create") {
      const start = Date.parse(calendarStart);
      const end = Date.parse(calendarEnd);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        setError("Calendar event-এর জন্য সঠিক start ও end date/time দিন।");
        return;
      }
      input = { title: value, start: new Date(start).toISOString(), end: new Date(end).toISOString() };
    } else input = { text: value };
    setDraftSteps((current) => [...current, { id, action: stepAction, input }]);
    setStepInput("");
    setReminderAt("");
    setCalendarStart("");
    setCalendarEnd("");
    setError(null);
  };

  const createPersonalWorkflow = async () => {
    const cleanName = name.trim();
    if (!cleanName || draftSteps.length < 1 || loading) return;
    setLoading(true);
    setError(null);
    try {
      const next = await savePersonalWorkflow({
        id: `workflow-${Date.now().toString(36)}`,
        name: cleanName,
        enabled: true,
        trigger: "manual",
        steps: draftSteps,
      });
      setWorkflows(next);
      setName("");
      setDraftSteps([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Workflow could not be saved.");
    } finally {
      setLoading(false);
    }
  };

  const runWorkflow = async (workflow: PersonalWorkflow, approvedStepIds: string[] = []) => {
    setBusyId(workflow.id);
    setError(null);
    setLastResult("");
    const adapters: WorkflowAdapters = {
      "assistant.ask": async (input) => {
        let answer = "";
        await streamReply(input.prompt ?? "", settings, (chunk) => { answer += chunk; });
        return { answer };
      },
      "research.search": async (input) => searchWebResearch(input.query ?? ""),
      "reminder.create": async (input) => {
        const at = new Date(input.at ?? "");
        if (!Number.isFinite(at.getTime())) throw new Error("Reminder date is invalid.");
        return scheduleLocalReminder({ title: input.title ?? "Badboy reminder", body: input.body, at });
      },
      "calendar.create": async (input) => {
        const start = new Date(input.start ?? "");
        const end = new Date(input.end ?? "");
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) throw new Error("Calendar event date is invalid.");
        const opened = await openCalendarDraft({ title: input.title ?? "Badboy event", start, end });
        if (!opened) throw new Error("Android Calendar did not open the event draft. No event was created.");
        return { calendarDraftOpened: true, userMustSaveInCalendar: true };
      },
      "telegram.send": async (input) => {
        await sendTelegramMessage(input.text ?? "");
        return { sent: true };
      },
    };
    try {
      const result = await executePersonalWorkflow(workflow, adapters, { approvedStepIds });
      setLastResult(JSON.stringify(result, null, 2));
      if (result.status === "failed" || result.status === "approval_required") setError(result.error);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Workflow execution failed.");
    } finally {
      setBusyId(null);
    }
  };

  const confirmRun = (workflow: PersonalWorkflow) => {
    if (workflowNeedsOwnerApproval(workflow)) {
      const sideEffectIds = workflow.steps
        .filter((step) => step.action === "reminder.create" || step.action === "calendar.create" || step.action === "telegram.send")
        .map((step) => step.id);
      Alert.alert(
        "Owner approval required",
        "এই workflow-তে reminder, calendar draft বা message-এর মতো side effect আছে। আপনি কি এই নির্দিষ্ট ধাপগুলো চালাতে অনুমতি দিচ্ছেন?",
        [
          { text: "বাতিল", style: "cancel" },
          { text: "অনুমতি দিয়ে চালান", onPress: () => { void runWorkflow(workflow, sideEffectIds); } },
        ],
      );
      return;
    }
    void runWorkflow(workflow);
  };

  const removeWorkflow = (workflow: PersonalWorkflow) => {
    Alert.alert("Workflow মুছবেন?", `“${workflow.name}” মুছে ফেলা হবে।`, [
      { text: "বাতিল", style: "cancel" },
      { text: "মুছুন", style: "destructive", onPress: () => {
        void deletePersonalWorkflow(workflow.id).then(setWorkflows).catch((cause) => {
          setError(cause instanceof Error ? cause.message : "Workflow could not be deleted.");
        });
      } },
    ]);
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, 12) + 14, paddingBottom: Math.max(insets.bottom, 20) + 90 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={[styles.eyebrow, { color: colors.primary }]}>PERSONAL AUTOMATION</Text>
      <Text style={[styles.title, { color: colors.foreground }]}>Workflow Builder</Text>
      <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
        আপনার নিজের ছোট workflow তৈরি করুন। এখন manual trigger চালু; scheduled workflow ও background execution আলাদা runtime verification না হওয়া পর্যন্ত বন্ধ।
      </Text>
      <IntegrationStatusCard
        colors={colors}
        integrationStatus={integrationStatus}
        offlineCapability={offlineCapability}
        statusError={integrationStatusError}
      />
      {/* Shared action errors render at the top of the screen (under the
          Integration Status card) instead of below the builder form, where
          they were off-screen after save/run/delete failures on device. */}
      {error ? <Text style={{ color: colors.destructive, marginVertical: 10 }}>{error}</Text> : null}

      <ReadOnlyIntegrationCard
        colors={colors}
        title="Home Assistant devices (read-only)"
        icon="home"
        buttonLabel="Load device states"
        busyLabel="Loading…"
        busy={homeAssistantBusy}
        disabled={homeAssistantBusy || !integrationStatus?.homeAssistant.configured}
        onLoad={() => { void loadHomeAssistantStates(); }}
        rows={homeAssistantStates.map((entity) => ({
          key: entity.entityId,
          title: entity.friendlyName || entity.entityId,
          body: `${entity.entityId} · ${entity.state}`,
        }))}
        note="Read-only device state. Configure HOME_ASSISTANT_URL and HOME_ASSISTANT_TOKEN as Worker secrets. Device control remains disabled until owner approval is implemented and tested."
      />

      <ReadOnlyIntegrationCard
        colors={colors}
        title="Slack channel history (read-only)"
        icon="message-square"
        buttonLabel="Load Slack messages"
        busyLabel="Loading…"
        busy={slackBusy}
        disabled={!/^[A-Z0-9]{6,32}$/.test(slackChannel.trim()) || slackBusy || !integrationStatus?.slack.configured}
        onLoad={() => { void loadSlackHistory(); }}
        input={{
          value: slackChannel,
          onChangeText: setSlackChannel,
          maxLength: 32,
          autoCapitalize: "characters",
          placeholder: "Slack channel ID (e.g. C123456)",
          accessibilityLabel: "Slack channel ID",
        }}
        rows={slackMessages.map((message, index) => ({
          key: `${message.timestamp}-${message.user}-${index}`,
          title: `${message.user} · ${message.timestamp}`,
          body: message.text || "(empty message)",
        }))}
        note="Read-only history. Configure SLACK_BOT_TOKEN as a Worker secret and grant the bot channels:history or groups:history. Sending is disabled."
      />

      <ReadOnlyIntegrationCard
        colors={colors}
        title="Google Calendar (read-only)"
        icon="calendar"
        buttonLabel="Load upcoming events"
        busyLabel="Loading…"
        busy={calendarBusy}
        disabled={calendarBusy || !integrationStatus?.googleCalendar.configured}
        onLoad={() => { void loadCalendarEvents(); }}
        rows={calendarEvents.map((event) => ({
          key: event.id,
          title: event.summary,
          body: `${event.start || "Date unavailable"}${event.location ? ` · ${event.location}` : ""}`,
        }))}
        note="Configure GOOGLE_CALENDAR_ACCESS_TOKEN as a Worker secret with read-only calendar scope. Event creation and modification remain disabled."
      />

      <ReadOnlyIntegrationCard
        colors={colors}
        title="Discord channel history (read-only)"
        icon="message-circle"
        buttonLabel="Load Discord messages"
        busyLabel="Loading…"
        busy={discordBusy}
        disabled={!/^\d{17,20}$/.test(discordChannel.trim()) || discordBusy}
        onLoad={() => { void loadDiscordHistory(); }}
        input={{
          value: discordChannel,
          onChangeText: setDiscordChannel,
          maxLength: 20,
          keyboardType: "number-pad",
          placeholder: "Discord channel ID",
          accessibilityLabel: "Discord channel ID",
        }}
        rows={discordMessages.map((message) => ({
          key: message.id,
          title: `${message.author} · ${new Date(message.timestamp).toLocaleString()}`,
          body: message.content || "(empty message)",
        }))}
        note="Read-only access. Configure DISCORD_BOT_TOKEN as a Worker secret and grant the bot View Channel and Read Message History permissions. Sending is disabled."
      />

      <WorkflowBuilderCard
        colors={colors}
        name={name}
        onChangeName={setName}
        stepAction={stepAction}
        onChangeStepAction={setStepAction}
        stepInput={stepInput}
        onChangeStepInput={setStepInput}
        reminderAt={reminderAt}
        onChangeReminderAt={setReminderAt}
        calendarStart={calendarStart}
        onChangeCalendarStart={setCalendarStart}
        calendarEnd={calendarEnd}
        onChangeCalendarEnd={setCalendarEnd}
        draftSteps={draftSteps}
        onAddStep={addDraftStep}
        onRemoveStep={(step) => setDraftSteps((current) => current.filter((item) => item.id !== step.id))}
        onSave={() => { void createPersonalWorkflow(); }}
        loading={loading}
      />
      {loading ? <ActivityIndicator color={colors.primary} /> : null}
      <Text style={[styles.sectionTitle, { color: colors.foreground, marginTop: 18 }]}>আপনার Workflows ({workflows.length})</Text>
      {!loading ? (
        <WorkflowList
          colors={colors}
          workflows={workflows}
          busyId={busyId}
          onRun={confirmRun}
          onDelete={removeWorkflow}
        />
      ) : null}
      {lastResult ? (
        <View style={[styles.result, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <Text style={[styles.sectionTitle, { color: colors.foreground }]}>সর্বশেষ Run Result</Text>
          <Text selectable style={[styles.resultText, { color: colors.mutedForeground }]}>{lastResult}</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16 },
  eyebrow: { fontSize: 11, fontWeight: "700", letterSpacing: 0.8 },
  title: { fontSize: 26, fontWeight: "800", marginTop: 4 },
  subtitle: { fontSize: 13, lineHeight: 20, marginTop: 6, marginBottom: 16 },
  sectionTitle: { fontSize: 16, fontWeight: "700" },
  result: { borderWidth: 1, borderRadius: 14, padding: 14, marginTop: 18, gap: 8 },
  resultText: { fontSize: 12, lineHeight: 18 },
});
