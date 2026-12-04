import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { WindyError, type Adoption, type CopyPackage, type Preview, type Research } from "./domain.js";

type Collection = "researches" | "packages";

export class Store {
  private readonly db: DatabaseSync;
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(this.root, "windy.sqlite"), { enableForeignKeyConstraints: true });
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS researches (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;" +
      "CREATE TABLE IF NOT EXISTS packages (id TEXT PRIMARY KEY, research_id TEXT NOT NULL REFERENCES researches(id), data TEXT NOT NULL) STRICT;" +
      "CREATE TABLE IF NOT EXISTS adoptions (package_id TEXT PRIMARY KEY REFERENCES packages(id), data TEXT NOT NULL) STRICT;" +
      "CREATE TABLE IF NOT EXISTS previews (id TEXT PRIMARY KEY, package_id TEXT NOT NULL REFERENCES packages(id), data TEXT NOT NULL) STRICT;",
    );
  }

  close(): void { this.db.close(); }

  saveResearch(value: Research): void {
    this.db.prepare("INSERT INTO researches (id, data) VALUES (?, ?)").run(value.id, JSON.stringify(value));
  }

  savePackage(value: CopyPackage): void {
    this.db.prepare("INSERT INTO packages (id, research_id, data) VALUES (?, ?, ?)").run(value.id, value.researchId, JSON.stringify(value));
  }

  private get<T>(collection: Collection, id: string): T {
    const row = this.db.prepare("SELECT data FROM " + collection + " WHERE id = ?").get(id);
    if (!row) throw new WindyError("找不到记录 " + id + "。", "not_found", 404);
    return JSON.parse(row.data as string) as T;
  }

  research(id: string): Research { return this.get("researches", id); }
  copyPackage(id: string): CopyPackage { return this.get("packages", id); }

  private list<T>(collection: Collection): T[] {
    return this.db.prepare("SELECT data FROM " + collection + " ORDER BY rowid DESC LIMIT 100").all()
      .map((row) => JSON.parse(row.data as string) as T);
  }

  researches(): Research[] { return this.list("researches"); }
  packages(): CopyPackage[] { return this.list("packages"); }

  adoption(id: string): Adoption | undefined {
    const row = this.db.prepare("SELECT data FROM adoptions WHERE package_id = ?").get(id);
    return row ? JSON.parse(row.data as string) as Adoption : undefined;
  }

  saveAdoption(value: Adoption): void {
    this.db.prepare("INSERT INTO adoptions (package_id, data) VALUES (?, ?) ON CONFLICT(package_id) DO UPDATE SET data = excluded.data")
      .run(value.packageId, JSON.stringify(value));
  }

  preview(id: string): Preview | undefined {
    const row = this.db.prepare("SELECT data FROM previews WHERE id = ?").get(id);
    return row ? JSON.parse(row.data as string) as Preview : undefined;
  }

  previews(packageId: string): Preview[] {
    return this.db.prepare("SELECT data FROM previews WHERE package_id = ? ORDER BY rowid DESC").all(packageId)
      .map((row) => JSON.parse(row.data as string) as Preview);
  }

  claimPreview(value: Preview, retry: boolean): boolean {
    const insert = "INSERT INTO previews (id, package_id, data) VALUES (?, ?, ?) ON CONFLICT(id) ";
    const parameters = [value.id, value.packageId, JSON.stringify(value)];
    if (!retry) return this.db.prepare(insert + "DO NOTHING").run(...parameters).changes === 1;

    const cutoff = new Date(Date.parse(value.createdAt) - 3 * 60 * 1000).toISOString();
    return this.db.prepare(insert + "DO UPDATE SET data = excluded.data WHERE " +
      "json_extract(previews.data, '$.status') = 'failed' OR " +
      "(json_extract(previews.data, '$.status') = 'running' AND json_extract(previews.data, '$.createdAt') < ?)")
      .run(...parameters, cutoff).changes === 1;
  }

  finishPreview(value: Preview): boolean {
    return this.db.prepare("UPDATE previews SET data = ? WHERE id = ? AND json_extract(data, '$.status') = 'running' " +
      "AND json_extract(data, '$.createdAt') = ?")
      .run(JSON.stringify(value), value.id, value.createdAt).changes === 1;
  }
}
