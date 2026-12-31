/**
 * Device-side dispatcher for internal-skill jobs delivered over the
 * authenticated Worker <-> device bridge. Only the five device-backed
 * categories have handlers here; other internal skills run on the Worker.
 */
import type { BrowserController } from './browserController';
import { browserController } from './browserController';
import { listDeviceFiles, readDeviceFile } from './deviceFiles';
import {
  miniAppCreate,
  miniAppInstall,
  miniAppRun,
  miniAppSign,
  miniAppValidate,
  type MiniAppDependencies,
} from './miniApps';
import { generatePet, hidePet, selectPetPack, showPet, type PetDependencies } from './petPack';
import { inspectPackageFile } from './reverseEngineeringDevice';
import { createExpoSandboxFs, type SandboxFs } from './sandbox';

export interface InternalDeviceDispatcherDeps {
  fs?: SandboxFs;
  browser?: BrowserController;
  signingKey?: () => Promise<string>;
  now?: () => Date;
}

function getFs(deps: InternalDeviceDispatcherDeps): SandboxFs {
  if (!deps.fs) deps.fs = createExpoSandboxFs();
  return deps.fs;
}

function asRecord(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {};
  return args as Record<string, unknown>;
}

function maxChars(args: Record<string, unknown>, fallback: number, max: number): number {
  const raw = args.max_chars;
  const value = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : fallback;
  return Math.min(max, Math.max(1, value));
}

export interface InternalDeviceDispatcher {
  (skillId: string, toolName: string, args: Record<string, unknown>): Promise<{ output: string }>;
}

export function createInternalDeviceDispatcher(deps: InternalDeviceDispatcherDeps = {}): InternalDeviceDispatcher {
  const controller = deps.browser ?? browserController;
  return async (skillId, toolName, rawArgs) => {
    const args = asRecord(rawArgs);
    switch (`${skillId}/${toolName}`) {
      case 'file_management/device_list_files':
        return { output: await listDeviceFiles(args, getFs(deps)) };
      case 'file_management/device_read_file':
        return { output: await readDeviceFile(args, getFs(deps)) };
      case 'browser_control/browser_open':
        return { output: await controller.open(String(args.url ?? '')) };
      case 'browser_control/browser_read':
        return { output: await controller.read(maxChars(args, 4000, 8000)) };
      case 'browser_control/browser_click':
        return { output: await controller.click(String(args.selector ?? '')) };
      case 'browser_control/browser_fill':
        return { output: await controller.fill(String(args.selector ?? ''), String(args.text ?? '')) };
      case 'browser_control/browser_screenshot':
        return { output: await controller.screenshot() };
      case 'mini_app_development/mini_app_create':
      case 'mini_app_development/mini_app_validate':
      case 'mini_app_development/mini_app_run':
      case 'mini_app_development/mini_app_sign':
      case 'mini_app_development/mini_app_install': {
        const miniDeps: MiniAppDependencies = {
          fs: getFs(deps),
          ...(deps.signingKey ? { getSigningKey: deps.signingKey } : {}),
          ...(deps.now ? { now: deps.now } : {}),
        };
        if (toolName === 'mini_app_create') return { output: await miniAppCreate(args, miniDeps) };
        if (toolName === 'mini_app_validate') return { output: await miniAppValidate(args, miniDeps) };
        if (toolName === 'mini_app_run') return { output: await miniAppRun(args, miniDeps) };
        if (toolName === 'mini_app_sign') return { output: await miniAppSign(args, miniDeps) };
        return { output: await miniAppInstall(args, miniDeps) };
      }
      case 'reverse_engineering/inspect_package_file':
        return { output: await inspectPackageFile(args, getFs(deps)) };
      case 'pet_pack/pet_generate':
      case 'pet_pack/pet_set_pack':
      case 'pet_pack/pet_show':
      case 'pet_pack/pet_hide': {
        const petDeps: PetDependencies = {
          fs: getFs(deps),
          ...(deps.now ? { now: deps.now } : {}),
        };
        if (toolName === 'pet_generate') return { output: await generatePet(args, petDeps) };
        if (toolName === 'pet_set_pack') return { output: await selectPetPack(args, petDeps) };
        if (toolName === 'pet_show') return { output: await showPet(petDeps.fs) };
        return { output: await hidePet() };
      }
      default:
        throw new Error(`Unsupported internal device tool: ${skillId}/${toolName}`);
    }
  };
}
