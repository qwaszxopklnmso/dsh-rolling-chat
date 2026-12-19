#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.dirname(fileURLToPath(import.meta.url))
const PACKAGES = [
  { dependency: 'dsh-rolling-chat', target: path.resolve(REPO_ROOT, 'host') },
  { dependency: 'dsh-rolling-chat-ui', target: path.resolve(REPO_ROOT, 'ui') },
]

const USAGE = `Install DSH Rolling Chat into a DeepSeek Harness profile.

Usage:
  node install.mjs [options]

Options:
  -p, --profile <name|path>  Profile name under <dsh-home>/profiles, or a profile directory
      --dsh-home <path>      DSH home directory (default: $DSH_HOME or ~/.dsh)
      --dry-run              Show planned changes without writing anything
      --force                Replace non-link entries in node_modules/<package>
  -h, --help                 Show this help

Without --profile, profiles under <dsh-home>/profiles are detected. A single
profile is used automatically; with several, an interactive selection is shown.`

function fail(message, code = 1) {
  console.error(`dsh-rolling-chat: ${message}`)
  process.exit(code)
}

function expandHome(value) {
  if (value === '~') return os.homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(os.homedir(), value.slice(2))
  return value
}

function parseArgs(argv) {
  const options = {
    profile: undefined,
    dshHome: process.env.DSH_HOME ? expandHome(process.env.DSH_HOME) : path.join(os.homedir(), '.dsh'),
    dryRun: false,
    force: false,
    help: false,
  }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '-h' || arg === '--help') options.help = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--force') options.force = true
    else if (arg === '-p' || arg === '--profile') {
      if (index + 1 >= argv.length) fail(`missing value for ${arg}\n\n${USAGE}`)
      options.profile = argv[++index]
    } else if (arg.startsWith('--profile=')) options.profile = arg.slice('--profile='.length)
    else if (arg === '--dsh-home') {
      if (index + 1 >= argv.length) fail(`missing value for ${arg}\n\n${USAGE}`)
      options.dshHome = expandHome(argv[++index])
    } else if (arg.startsWith('--dsh-home=')) options.dshHome = expandHome(arg.slice('--dsh-home='.length))
    else fail(`unknown argument: ${arg}\n\n${USAGE}`)
  }
  options.dshHome = path.resolve(options.dshHome)
  return options
}

function statSafe(target) {
  try {
    return fs.statSync(target)
  } catch {
    return undefined
  }
}

function isDirectory(target) {
  return statSafe(target)?.isDirectory() === true
}

function isFile(target) {
  return statSafe(target)?.isFile() === true
}

function profileNames(dshHome) {
  const profilesDir = path.join(dshHome, 'profiles')
  if (!isDirectory(profilesDir)) return []
  return fs.readdirSync(profilesDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .filter(name => isFile(path.join(profilesDir, name, 'package.json')))
    .sort()
}

async function chooseProfile(options) {
  const profilesDir = path.join(options.dshHome, 'profiles')

  if (options.profile !== undefined) {
    const raw = expandHome(options.profile)
    const named = path.join(profilesDir, raw)
    const pathCandidate = path.resolve(raw)
    let candidate
    if (isDirectory(named)) candidate = named
    else if (isDirectory(pathCandidate)) candidate = pathCandidate
    else if (isFile(pathCandidate) && path.basename(pathCandidate) === 'package.json') candidate = path.dirname(pathCandidate)
    if (candidate === undefined) {
      const available = profileNames(options.dshHome)
      const hint = available.length > 0 ? `\navailable profiles: ${available.join(', ')}` : ''
      fail(`profile not found: ${raw}${hint}\nPass a profile name or directory with --profile.`)
    }
    return candidate
  }

  const names = profileNames(options.dshHome)
  if (names.length === 0) {
    fail(`no DSH profiles found under ${profilesDir}. Pass --profile <name|path> or --dsh-home <path>.`)
  }
  if (names.length === 1) return path.join(profilesDir, names[0])

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    fail(`multiple DSH profiles found: ${names.join(', ')}\nPass --profile <name|path> (or run interactively).`, 2)
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    console.log(`DSH profiles found under ${profilesDir}:`)
    names.forEach((name, index) => console.log(`  ${index + 1}. ${name}`))
    while (true) {
      const answer = (await rl.question('Choose a profile number (empty cancels): ')).trim()
      if (answer === '') return undefined
      const chosen = Number(answer)
      if (Number.isInteger(chosen) && chosen >= 1 && chosen <= names.length) {
        return path.join(profilesDir, names[chosen - 1])
      }
      console.log('Please enter a valid number.')
    }
  } finally {
    rl.close()
  }
}

function readProfile(profileDir) {
  const packagePath = path.join(profileDir, 'package.json')
  if (!isDirectory(profileDir)) fail(`profile directory not found: ${profileDir}`)
  if (!isFile(packagePath)) fail(`not a DSH profile (package.json missing): ${profileDir}`)
  let pkg
  try {
    pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'))
  } catch (error) {
    fail(`cannot read ${packagePath}: ${error.message}`)
  }
  const problems = []
  if (pkg.dependencies === null || typeof pkg.dependencies !== 'object' || Array.isArray(pkg.dependencies)) {
    problems.push('package.json "dependencies" is missing')
  }
  if (pkg.dsh === null || typeof pkg.dsh !== 'object' || Array.isArray(pkg.dsh)) {
    problems.push('package.json "dsh" is missing')
  } else if (pkg.dsh.profile === null || typeof pkg.dsh.profile !== 'object' || Array.isArray(pkg.dsh.profile)) {
    problems.push('package.json "dsh.profile" is missing')
  } else if (!Array.isArray(pkg.dsh.profile.bundles)) {
    problems.push('package.json "dsh.profile.bundles" is missing')
  }
  if (problems.length > 0) fail(`not a recognizable DSH profile (${profileDir}): ${problems.join('; ')}`)
  return { pkg, packagePath }
}

function comparablePath(target) {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function linkPointsTo(linkPath, target) {
  try {
    return comparablePath(fs.realpathSync(linkPath)) === comparablePath(fs.realpathSync(target))
  } catch {
    try {
      return comparablePath(path.resolve(path.dirname(linkPath), fs.readlinkSync(linkPath))) === comparablePath(target)
    } catch {
      return false
    }
  }
}

function removeExistingEntry(entryPath, action) {
  if (action === 'replace-link') {
    try {
      fs.unlinkSync(entryPath)
    } catch {
      fs.rmdirSync(entryPath)
    }
    return
  }
  fs.rmSync(entryPath, { recursive: true, force: true })
}

function planInstall(profileDir, options) {
  const { pkg, packagePath } = readProfile(profileDir)
  const dependencyChanges = []
  const dependencySpecs = new Map()
  for (const entry of PACKAGES) {
    if (!isDirectory(entry.target) || !isFile(path.join(entry.target, 'package.json'))) {
      fail(`repository package is incomplete: ${entry.target}`)
    }
    const spec = `link:${entry.target.replaceAll('\\', '/')}`
    dependencySpecs.set(entry.dependency, spec)
    if (pkg.dependencies[entry.dependency] !== spec) {
      dependencyChanges.push({ name: entry.dependency, previous: pkg.dependencies[entry.dependency], next: spec })
    }
  }

  const bundleAdditions = PACKAGES
    .map(entry => entry.dependency)
    .filter(name => !pkg.dsh.profile.bundles.includes(name))

  const nodeModulesDir = path.join(profileDir, 'node_modules')
  if (fs.existsSync(nodeModulesDir) && !isDirectory(nodeModulesDir)) {
    fail(`${nodeModulesDir} exists but is not a directory`)
  }

  const links = []
  for (const entry of PACKAGES) {
    const linkPath = path.join(nodeModulesDir, entry.dependency)
    const existing = fs.lstatSync(linkPath, { throwIfNoEntry: false })
    let action
    if (existing === undefined) action = 'create'
    else if (existing.isSymbolicLink()) action = linkPointsTo(linkPath, entry.target) ? 'keep' : 'replace-link'
    else {
      if (!options.force) {
        fail(`${linkPath} already exists and is not a link. Re-run with --force to replace it.`)
      }
      action = existing.isDirectory() ? 'replace-directory' : 'replace-file'
    }
    links.push({ ...entry, linkPath, action })
  }

  return {
    pkg,
    packagePath,
    dependencyChanges,
    dependencySpecs,
    bundleAdditions,
    nodeModulesDir,
    createNodeModules: !isDirectory(nodeModulesDir),
    links,
  }
}

function printPlan(profileDir, plan) {
  console.log(`Profile: ${profileDir}`)
  if (plan.dependencyChanges.length === 0) {
    console.log('  dependencies: already up to date')
  } else {
    for (const change of plan.dependencyChanges) {
      console.log(`  dependency ${change.name}: ${change.previous ?? '(missing)'} -> ${change.next}`)
    }
  }
  console.log(plan.bundleAdditions.length === 0
    ? '  bundles: already registered'
    : `  add bundles: ${plan.bundleAdditions.join(', ')}`)
  if (plan.createNodeModules) console.log(`  create directory: ${plan.nodeModulesDir}`)
  for (const link of plan.links) {
    if (link.action === 'keep') console.log(`  keep link: ${link.linkPath} -> ${link.target}`)
    else if (link.action === 'create') console.log(`  create link: ${link.linkPath} -> ${link.target}`)
    else if (link.action === 'replace-link') console.log(`  repoint link: ${link.linkPath} -> ${link.target}`)
    else console.log(`  replace ${link.action.replace('replace-', '')}: ${link.linkPath} -> ${link.target}`)
  }
}

function applyPlan(plan, options) {
  if (!options.dryRun) {
    if (plan.createNodeModules) fs.mkdirSync(plan.nodeModulesDir, { recursive: true })
    for (const link of plan.links) {
      if (link.action === 'keep') continue
      const existing = fs.lstatSync(link.linkPath, { throwIfNoEntry: false })
      if (existing !== undefined) removeExistingEntry(link.linkPath, link.action)
      fs.symlinkSync(link.target, link.linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    }
  }

  if (plan.dependencyChanges.length > 0 || plan.bundleAdditions.length > 0) {
    for (const [name, spec] of plan.dependencySpecs) plan.pkg.dependencies[name] = spec
    for (const name of plan.bundleAdditions) plan.pkg.dsh.profile.bundles.push(name)
    const next = `${JSON.stringify(plan.pkg, null, 2)}\n`
    if (!options.dryRun) fs.writeFileSync(plan.packagePath, next)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(USAGE)
    return
  }
  const profileDir = await chooseProfile(options)
  if (profileDir === undefined) {
    console.error('dsh-rolling-chat: cancelled')
    process.exitCode = 130
    return
  }
  const plan = planInstall(profileDir, options)
  printPlan(profileDir, plan)
  applyPlan(plan, options)
  if (options.dryRun) {
    console.log('\nDry run: no files were changed.')
    return
  }
  console.log(`\nInstalled into ${profileDir}.`)
  console.log('Restart DSH desktop (hot restart, or exit and reopen) or start a new terminal session.')
  console.log('Then create a new chat and choose the "滚动聊天" preset.')
}

await main()
