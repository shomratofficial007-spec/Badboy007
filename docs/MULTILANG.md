# Multi-language codegen, validation and execution

The `src/multilang` module adds a language router, per-language adapters, a
validated registry and an execution pipeline to Badboy AI. It covers 26
languages: the original 13 (C#, Ruby, Solidity, Bash, R, Julia, Objective-C,
Lua, Synoema, Turn, Quasar, LUME, Linguine) and 13 more (Gleam, MoonBit,
Sleight, GLP, Qasida, Ion, Pluto, Vale, Hylo, Jai, Hare, Zen C, Hoon).

The registry is the single source of truth: `config/languages.yaml`. Every
command in it is a real argv array copied from the language's documentation.
Nothing is shell-interpolated, and a missing toolchain is reported as
`unsupported`, never replaced by a made-up command.

> Note: the follow-up request said "12 languages" but listed 13 names. All 13
> are implemented.

## Quick start

```sh
# List the registry
node --experimental-strip-types --no-warnings src/multilang/cli.ts list

# Validate the registry and every hello/function sample
node --experimental-strip-types --no-warnings src/multilang/cli.ts check

# Validate one file, then plan or run the pipeline
node --experimental-strip-types --no-warnings src/multilang/cli.ts validate --lang hare --file main.ha
node --experimental-strip-types --no-warnings src/multilang/cli.ts plan --lang gleam --stages build,run
node --experimental-strip-types --no-warnings src/multilang/cli.ts run --lang bash --stages run

# Repo scripts (require pnpm)
pnpm multilang:check
pnpm multilang:typecheck
pnpm multilang:test
```

## Architecture

| File | Responsibility |
| --- | --- |
| `src/multilang/types.ts` | Shared interfaces (`LanguageConfig`, `StageResult`, `PipelineReport`, ...). |
| `src/multilang/config.ts` | Loads and validates `config/languages.yaml` (strict schema, duplicate ids/extensions, secret scan). |
| `src/multilang/router.ts` | Language detection from explicit id, extension, shebang, markers and content heuristics. |
| `src/multilang/adapters/*` | One adapter per language plus `StructuredAdapter` for lexical validators. |
| `src/multilang/pipeline.ts` | `validate -> build -> run -> test` (plus optional `prepare`, `syntax`, `lint`). |
| `src/multilang/executor.ts` | Shell-free local executor with timeouts and output caps. |
| `src/multilang/docker.ts` | Builds `docker run` argv with a workspace mount and network gating. |
| `src/multilang/cli.ts` | `list`, `check`, `detect`, `validate`, `sample`, `plan`, `run`. |

## Support matrix

`Fallback` is the registry's fallback order. `-` means no managed Docker image;
those languages run only when their CLI is installed locally.

| ID | Extensions | Status | Documented commands | Fallback | Docker |
| --- | --- | --- | --- | --- | --- |
| `csharp` | `.cs`, `.csx` | stable | `dotnet build/run/test`, `dotnet format` | local > docker | `mcr.microsoft.com/dotnet/sdk:8.0` |
| `ruby` | `.rb`, `.rake` | stable | `ruby -c`, `ruby`, `rubocop` | local > docker | `ruby:3.3-alpine` |
| `solidity` | `.sol` | stable | `forge build/test/fmt` | local > docker | `ghcr.io/foundry-rs/foundry:stable` |
| `bash` | `.sh`, `.bash` | stable | `bash -n`, `bash`, `shellcheck` | local > docker | `bash:5.2` |
| `r` | `.R`, `.r` | stable | `Rscript`, parser check, lintr | local > docker | `r-base:4.4.2` |
| `julia` | `.jl` | stable | `julia --project`, `Meta.parseall`, Pkg.test | local > docker | `julia:1.11` |
| `objective-c` | `.m`, `.mm` | stable | `clang -fobjc-arc`, compiled binary | local > docker | `ubuntu:24.04` |
| `lua` | `.lua` | stable | `luac -p`, `lua`, `luacheck` | local > docker | `lua:5.4` |
| `synoema` | `.sno`, `.snm`, `.snp` | experimental | `synoema run/typecheck/test` | local > docker | `rust:1.85-bookworm` |
| `turn` | `.tn` | experimental | `turn run --sandbox` | local > docker | `rust:1.85-bookworm` |
| `quasar` | `.qs`, `.quasar` | experimental | transpile, then `python3` | transpile > local > docker | `python:3.12-slim` |
| `lume` | `.lume` | experimental | `lume build/run/lint/test` | local > docker | `node:22-bookworm` |
| `linguine` | `.lg`, `.linguine` | experimental | transpile, then `python3` | transpile > local > docker | `python:3.12-slim` |
| `gleam` | `.gleam` | stable | `gleam build/run/test/format` | local > docker | `gleamlang/gleam:latest` |
| `moonbit` | `.mbt` | experimental | `moon check/build/run/test` | local > docker | `debian:bookworm` + installer |
| `sleight` | `.sl` | experimental | `sleight {file}` (reference compiler) | local > docker | `debian:bookworm` + source build |
| `glp` | `.glp` | prototype | validator only (research formalism) | local | - |
| `qasida` | `.fg` | experimental | `qasida build/run/fmt` | local > docker | `python:3.12-slim` + `qasida==2.4.0` |
| `ion` | `.ion` | prototype | validator only (Bitwise tree) | local | - |
| `pluto` | `.spt`, `.pt` | experimental | `pluto {file}`, run `{project}/main` | local | - |
| `vale` | `.vale` | prototype | last released `valec` (archived) | local | - |
| `hylo` | `.hylo` | experimental | `hc {file} -o {out}`, run `{out}` | local | - |
| `jai` | `.jai` | prototype | validator only (closed source) | local | - |
| `hare` | `.ha` | stable | `hare build/run/test` | local > docker | `alpine:edge` + `apk add hare` |
| `zen-c` | `.zc` | experimental | `zc build/run/test` | local > docker | `ubuntu:24.04` + source build |
| `hoon` | `.hoon` | prototype | validator only (needs an Urbit pier) | local | - |

## Validation

Adapters validate structure, not compilation. The shared `StructuredAdapter`
masks comments and string literals, balances delimiters, enforces indentation
where it matters (Pluto: four spaces, no tabs), checks entry points and applies
language-specific rules. Examples:

- Gleam: `pub fn main`, `gleam/io` import before `io.println`, no `console.log`/`let mut`.
- MoonBit: `fn main` block form; `fn main()` is a warning.
- Sleight: every binder needs `erased`, `many` or `unique`; signatures need `->`.
- GLP: clauses end with `.`, `:-` needs a body, `?-` queries end with `.`.
- Qasida: `fn main`, C-like declarations, mutable bindings usually annotated.
- Pluto: no `fn`/`def`, tabs rejected, four-space blocks.
- Vale: `exported func main`, no class keywords, no fake GC API.
- Hylo: `public fun main()` with no parameters, `fun` not `fn`.
- Jai: `main :: ()`, `#import "Basic"`.
- Hare: `export fn main` returning `void`, `use fmt;`, `!` error assertions.
- Zen C: `fn main`, `std/io.zc` import for `println`, no C++ namespaces.
- Hoon: rune-based; keyword-looking statements are rejected.
- GLP, Ion, Jai and Hoon are validator-only in this registry; they never claim to compile.

The validators are intentionally conservative: a passing check means "no known
structural problem", not "the official compiler accepts this file".

## Execution pipeline

```ts
import { runPipeline } from './src/multilang/pipeline.ts';

const report = await runPipeline(
  { language: 'gleam', stages: ['build', 'run'] },
  { mode: 'auto' },
);
```

Stages run in the requested order; the default is `build`, `run`. Supported
stages are `prepare`, `syntax`, `build`, `run`, `lint`, `test`. `validate`
always runs first and stops the pipeline on an error. A registry `prepare`
command (e.g. Julia `Pkg.instantiate`) runs automatically before the first
requested stage that depends on it. Adapter `resolveCommand` overrides are
honoured per execution target (e.g. Objective-C GNUstep flags on Linux/Docker
vs `-framework Foundation` on macOS, and Solidity `run` without a test
function reported as `unsupported`). Ruby uses `bundle exec` when the workdir
has a `Gemfile` and Bundler is available.

Placeholders expanded inside the job workdir:

| Placeholder | Local value | Docker value |
| --- | --- | --- |
| `{file}` | absolute source path | source filename |
| `{out}` | `out/<name>` absolute | `out/<name>` relative |
| `{project}` / `{dir}` | workdir absolute | `.` |
| `{transpiled}` | generated `main.py` | `main.py` |

Behaviour:

- `mode: 'plan'` resolves commands and returns them without probing or running.
- `mode: 'auto'` tries `local`, then an allowed `docker` fallback.
- `mode: 'local'` and `mode: 'docker'` restrict the attempt.
- A missing binary/image yields `status: 'unsupported'` plus
  `TOOLCHAIN_UNAVAILABLE` and the documented install link.
- A non-zero exit yields `status: 'failed'` and stops later required stages.
- Stages listed in `optional` may fail without failing the report.
- Docker setup that needs network (`apt-get`, `apk`, `pip`, `npm`, `cargo`,
  `git`) is blocked unless the caller passes `allowNetwork` /
  `--allow-network`.
- Transpilation-first languages (`quasar`, `linguine`) generate a local
  deterministic subset and then run it with `python3` (local or Docker).

## Docker testing (PC / CI)

`src/multilang/docker-test.ts` runs hello samples inside real containers:

```sh
# Prerequisites: Docker CLI on PATH and a running daemon
docker info

# Fast subset (small images): bash, lua, ruby, quasar, linguine
pnpm multilang:docker-test

# Specific languages
pnpm multilang:docker-test -- bash lua gleam

# Everything with a Docker fallback (19 languages; slow, needs network)
pnpm multilang:docker-test -- --all
```

Notes:

- Exit code `2` means Docker is unavailable or the arguments are wrong;
  the script prints the exact remedy. Exit `1` means a container run failed.
- Images are pulled on first use (several GB total for `--all`); cached
  images make later runs much faster. `MULTILANG_DOCKER_TIMEOUT_MS` can
  raise the per-command timeout (default 15 minutes).
- Transient failures auto-recover: the script waits for a booting daemon,
  and a failed language is retried once after re-pulling its image
  (`MULTILANG_DOCKER_RETRIES` controls this, default 1, max 3). A
  deterministic registry/code bug still fails loudly after the retries.
- Network is allowed inside the container only for languages whose registry
  entry needs it (package installs, source builds).
- Solidity passes on `build` alone; its `run` is unsupported without a test
  function. The 7 local-only languages (`glp`, `ion`, `pluto`, `vale`,
  `hylo`, `jai`, `hoon`) have no Docker image and are skipped by selection.
- GitHub Actions runs the same script via `.github/workflows/multilang-docker.yml`:
  fast subset on multilang-related pull requests, full suite roughly every
  15 days (1st and 16th) and on manual dispatch. The Android/proot host has
  no Docker daemon, so there the script exits with code `2` and instructions
  instead of pretending to run.

## Honest limitations

- Gleam projects download `gleam_stdlib` from Hex; the generated `gleam.toml`
  declares the dependency, so local runs and the Docker fallback need network
  access (`--allow-network`).
- Most compilers are not installed on the Android/CI host. The pipeline proves
  only the local toolchains that exist (`bash`, `lua`, `node`, `clang` at the
  time of writing); everything else reports `unsupported` with installation
  instructions.
- `glp`, `ion`, `jai`, `hoon` have no packaged public CLI; they are
  validator-only. Hoon normally needs an Urbit pier.
- `vale` is archived upstream; the registry targets the last `valec` release.
  Valen is a successor and is not wire-compatible.
- `hylo` requires the pinned Swift/LLVM toolchain; `pluto` requires a locally
  built Go+LLVM compiler; neither publishes a managed image.
- `moonbit`, `sleight` and `zen-c` build their compiler in the Docker fallback,
  which needs network access and is slower than a native install.
- `sleight` wraps the reference `bin/main.exe` with an adapter-provided
  `sleight` script; that wrapper is not upstream.
- `qasida` is pinned to `qasida==2.4.0`; newer releases may add CLI flags.
- `synoema` upstream was not reachable during verification, so its CLI behavior
  is documented from the existing registry and adapter only.
- Dockerd is usually unavailable on the Android/proot host; the vitest suite
  covers Docker argv construction and gating, while real container runs use
  `src/multilang/docker-test.ts` on a PC or GitHub Actions (see above).
- Source-only detection is heuristic: a bare `println("Hello")` with no
  filename, shebang or distinctive markers is genuinely ambiguous between
  several languages, so pass `--lang` or a filename for those.

## Security

- Commands are argv arrays executed with `shell: false`.
- Local subprocesses do not inherit host credential environment variables
  (keys matching API key/token/secret/password patterns are stripped), and a
  timeout kills the whole process group, not just the direct child.
- Docker runs mount the job workdir at `/work`; network is denied unless both
  the registry and the caller allow it.
- The config loader rejects shell syntax in executables and scans the registry
  for common credential patterns.
- Credentials are never read from or written to the registry, adapters or
  generated samples.

## Adding a language

1. Add an entry to `config/languages.yaml` using documented commands only.
   For a validator-only language use `fallback.order: [local]` and
   `docker.image: ""`.
2. Implement an adapter in `src/multilang/adapters/`; extend
   `StructuredAdapter` when there is no local compiler, or `ConfigAdapter` for
   project scaffolding and command resolution.
3. Register the factory in `src/multilang/adapters/registry.ts` and add
   aliases/strong markers in `src/multilang/router.ts`.
4. Add hello/function samples and targeted rules to
   `src/multilang/tests/languages.test.ts`.
5. Run `pnpm multilang:typecheck`, `pnpm multilang:test` and
   `pnpm multilang:check`.
