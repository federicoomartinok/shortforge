---
name: verify
description: Prove a change to ShortForge works, from a clean clone, with no screen and no sound. Use before saying a change to the engine, CLI, checks, hooks or skills is done, or when reviewing one.
license: Apache-2.0
---

# Verify a change

**Why:** tests passing in a used checkout can hide a missing file or dependency,
and a check nobody has seen fail may not check anything.

Never play the video or audio (AGENTS.md rule 5): read files and probes. If the
machine is in use and you were told not to render or run the full suite, stop
after step 2, push, and take steps 3 and 4 from CI's `render` job.

## 1. Clean clone

Commit first: a clone only holds what is committed.

```sh
git clone . "<empty folder outside the repository>"
cd "<that folder>"
git checkout <your branch>
npm ci
```

## 2. Checks, and a case that must fail

```sh
npm run check
```

Expect `0 error(s)`. Then take the facts away from one scene of a throwaway copy
of the demo: `check` must reject it, because the scene states a number with no
source.

```sh
node -e "const f=require('fs'),os=require('os'),p=require('path');const d=f.mkdtempSync(p.join(os.tmpdir(),'sf-verify-'));f.cpSync('examples/demo-channel',d,{recursive:true});const file=p.join(d,'work/glass-rain/script.json');const s=JSON.parse(f.readFileSync(file));delete s.scenes[0].facts;f.writeFileSync(file,JSON.stringify(s));const r=require('child_process').spawnSync(process.execPath,['cli/index.mjs','check','--dir',d],{stdio:'inherit'});f.rmSync(d,{recursive:true,force:true});process.exitCode=r.status===1?0:1;console.log(r.status===1?'OK: check rejected it':'BROKEN: check accepted it')"
```

Do the same for your own change: run the new test or case once without the fix
and watch it fail.

## 3. Render the example, silent

Needs FFmpeg.

```sh
npm run demo
npm run check
node cli/index.mjs qa-prep glass-rain --dir examples/demo-channel
```

`demo` uses the silent voice, so it makes no sound and needs no model or key.

## 4. Look at the result

Read every `examples/demo-channel/work/glass-rain/qa-input/sheet-*.jpg` and
`cover.jpg` as images, and `video.json` for size, duration and loudness. Text
must be complete and out of the shaded parts.

## Report

Say which steps ran, paste the last line of each, and name what you did not run.
Then delete the clone.
