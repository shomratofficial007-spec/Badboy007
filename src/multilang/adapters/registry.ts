import type { LanguageAdapter, LanguageConfig } from '../types.ts';
import { BashAdapter } from './bash.ts';
import { CSharpAdapter } from './csharp.ts';
import { GleamAdapter } from './gleam.ts';
import { GlpAdapter } from './glp.ts';
import { GenericAdapter } from './generic.ts';
import { HareAdapter } from './hare.ts';
import { HoonAdapter } from './hoon.ts';
import { HyloAdapter } from './hylo.ts';
import { IonAdapter } from './ion.ts';
import { JaiAdapter } from './jai.ts';
import { JuliaAdapter } from './julia.ts';
import { LinguineAdapter } from './linguine.ts';
import { LuaAdapter } from './lua.ts';
import { LumeAdapter } from './lume.ts';
import { MoonBitAdapter } from './moonbit.ts';
import { ObjectiveCAdapter } from './objc.ts';
import { PlutoAdapter } from './pluto.ts';
import { QasidaAdapter } from './qasida.ts';
import { QuasarAdapter } from './quasar.ts';
import { RAdapter } from './r.ts';
import { RubyAdapter } from './ruby.ts';
import { SleightAdapter } from './sleight.ts';
import { SolidityAdapter } from './solidity.ts';
import { SynoemaAdapter } from './synoema.ts';
import { TurnAdapter } from './turn.ts';
import { ValeAdapter } from './vale.ts';
import { ZenCAdapter } from './zen-c.ts';

type AdapterFactory = (config: LanguageConfig) => LanguageAdapter;

const FACTORIES: Record<string, AdapterFactory> = {
  csharp: (config) => new CSharpAdapter(config),
  ruby: (config) => new RubyAdapter(config),
  solidity: (config) => new SolidityAdapter(config),
  bash: (config) => new BashAdapter(config),
  r: (config) => new RAdapter(config),
  julia: (config) => new JuliaAdapter(config),
  'objective-c': (config) => new ObjectiveCAdapter(config),
  lua: (config) => new LuaAdapter(config),
  synoema: (config) => new SynoemaAdapter(config),
  turn: (config) => new TurnAdapter(config),
  quasar: (config) => new QuasarAdapter(config),
  lume: (config) => new LumeAdapter(config),
  linguine: (config) => new LinguineAdapter(config),
  gleam: (config) => new GleamAdapter(config),
  moonbit: (config) => new MoonBitAdapter(config),
  sleight: (config) => new SleightAdapter(config),
  glp: (config) => new GlpAdapter(config),
  qasida: (config) => new QasidaAdapter(config),
  ion: (config) => new IonAdapter(config),
  pluto: (config) => new PlutoAdapter(config),
  vale: (config) => new ValeAdapter(config),
  hylo: (config) => new HyloAdapter(config),
  jai: (config) => new JaiAdapter(config),
  hare: (config) => new HareAdapter(config),
  'zen-c': (config) => new ZenCAdapter(config),
  hoon: (config) => new HoonAdapter(config),
};

export const ADAPTER_IDS = Object.freeze(Object.keys(FACTORIES));

export function createAdapter(config: LanguageConfig): LanguageAdapter {
  const factory = FACTORIES[config.id];
  return factory ? factory(config) : new GenericAdapter(config);
}
