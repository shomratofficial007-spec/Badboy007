import { Feather } from '@expo/vector-icons';
import { Text, View } from 'react-native';

import type { AgentRouteStatus, AgentStageStatus } from '@/lib/assistant/api';

export type ChatAgentStatusStripProps = {
  mutedForeground: string;
  agentStageStatus: AgentStageStatus | null;
  agentRouteStatus: AgentRouteStatus | null;
};

function stageLabel(stage: string): string {
  if (stage === 'tool-calling') return 'Tool Calling';
  return stage.charAt(0).toUpperCase() + stage.slice(1);
}

function stageStatusBn(status: string): string {
  if (status === 'started') return 'চলছে';
  if (status === 'completed') return 'সম্পন্ন';
  return 'ব্যর্থ';
}

export function ChatAgentStatusStrip({
  mutedForeground,
  agentStageStatus,
  agentRouteStatus,
}: ChatAgentStatusStripProps) {
  return (
    <>
      {agentStageStatus ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 5 }}>
          <Text style={{ color: mutedForeground, fontSize: 10 }}>
            {stageLabel(agentStageStatus.stage)} · {stageStatusBn(agentStageStatus.status)}
          </Text>
        </View>
      ) : null}
      {agentRouteStatus ? (
        <View style={{ paddingHorizontal: 14, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Feather
            name={
              agentRouteStatus.route === 'local'
                ? 'smartphone'
                : agentRouteStatus.route === 'free-fallback'
                  ? 'cloud'
                  : 'server'
            }
            size={13}
            color={agentRouteStatus.route === 'free-fallback' ? '#d97706' : mutedForeground}
          />
          <Text numberOfLines={2} style={{ flex: 1, color: mutedForeground, fontSize: 11 }}>
            {agentRouteStatus.route === 'local'
              ? 'Local OmniRoute · on-device'
              : agentRouteStatus.route === 'free-fallback'
                ? (agentRouteStatus.provider ?? 'Groq') + ' backup · ' + (agentRouteStatus.reason ?? 'Local router unavailable')
                : (agentRouteStatus.provider ?? 'Server AI')}
          </Text>
        </View>
      ) : null}
    </>
  );
}
