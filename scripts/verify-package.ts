import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join, relative, resolve } from "node:path"

const archiveArgument = process.argv[2]
if (archiveArgument === undefined) {
  throw new Error("Usage: bun run scripts/verify-package.ts <package.tgz>")
}

const archive = resolve(archiveArgument)
const temporaryDirectory = await mkdtemp(join(tmpdir(), "opencode-hover-preview-package-"))

async function findFiles(directory: string, extension: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) return findFiles(path, extension)
      return entry.isFile() && entry.name.endsWith(extension) ? [path] : []
    }),
  )
  return files.flat().sort()
}

function run(command: string[], cwd?: string): void {
  const result = Bun.spawnSync(command, {
    ...(cwd === undefined ? {} : { cwd }),
    stdout: "pipe",
    stderr: "pipe",
  })
  if (result.exitCode === 0) return

  const output = `${result.stdout.toString()}${result.stderr.toString()}`.trim()
  throw new Error(`Command failed: ${command.join(" ")}\n${output}`)
}

try {
  const packageArchive = new Bun.Archive(await Bun.file(archive).bytes())
  await packageArchive.extract(temporaryDirectory)

  const packageDirectory = join(temporaryDirectory, "package")
  const tsxFiles = await findFiles(packageDirectory, ".tsx")
  if (tsxFiles.length === 0) {
    throw new Error(`Package ${basename(archive)} does not contain any TSX files`)
  }

  const outputDirectory = join(temporaryDirectory, "transformed")
  for (const [index, tsxFile] of tsxFiles.entries()) {
    const output = join(outputDirectory, `${index}.js`)
    run(
      [
        process.execPath,
        "build",
        relative(packageDirectory, tsxFile),
        "--outfile",
        output,
        "--target",
        "bun",
        "--packages",
        "external",
      ],
      packageDirectory,
    )

    const transformed = await readFile(output, "utf8")
    if (/["']react\/jsx(?:-dev)?-runtime["']/.test(transformed)) {
      throw new Error(
        `Packaged TSX file ${relative(packageDirectory, tsxFile)} resolves the React JSX runtime`,
      )
    }
    if (!/["']@opentui\/solid\/jsx(?:-dev)?-runtime["']/.test(transformed)) {
      throw new Error(
        `Packaged TSX file ${relative(packageDirectory, tsxFile)} does not resolve the OpenTUI JSX runtime`,
      )
    }
  }

  console.log(`Verified ${tsxFiles.length} packaged TSX files in ${basename(archive)}`)
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true })
}
