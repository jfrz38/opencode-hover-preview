import { expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, relative, resolve } from "node:path"

const projectDirectory = resolve(import.meta.dir, "..")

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

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  })
  if (result.exitCode === 0) return

  const output = `${result.stdout.toString()}${result.stderr.toString()}`.trim()
  throw new Error(`Command failed: ${command.join(" ")}\n${output}`)
}

test("all packaged TSX files resolve the OpenTUI JSX runtime", async () => {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), "opencode-hover-preview-package-"))

  try {
    const archiveDirectory = join(temporaryDirectory, "archive")
    await mkdir(archiveDirectory)
    run(
      [process.execPath, "pm", "pack", "--destination", archiveDirectory],
      projectDirectory,
    )

    const archiveNames = (await readdir(archiveDirectory)).filter((name) =>
      name.endsWith(".tgz"),
    )
    expect(archiveNames).toHaveLength(1)

    const archiveName = archiveNames[0]
    if (archiveName === undefined) throw new Error("Package archive was not created")

    const packageArchive = new Bun.Archive(
      await Bun.file(join(archiveDirectory, archiveName)).bytes(),
    )
    const extractedDirectory = join(temporaryDirectory, "extracted")
    await packageArchive.extract(extractedDirectory)

    const packageDirectory = join(extractedDirectory, "package")
    const tsxFiles = await findFiles(packageDirectory, ".tsx")
    expect(tsxFiles.length).toBeGreaterThan(0)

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
      expect(/["']react\/jsx(?:-dev)?-runtime["']/.test(transformed)).toBe(false)
      expect(
        /["']@opentui\/solid\/jsx(?:-dev)?-runtime["']/.test(transformed),
      ).toBe(true)
    }
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true })
  }
})
