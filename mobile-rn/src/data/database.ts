import * as SQLite from "expo-sqlite";

let databasePromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function migrateChatSessions(database: SQLite.SQLiteDatabase): Promise<void> {
  const columns = await database.getAllAsync<{ name: string }>("PRAGMA table_info(chat_messages)");
  if (!columns.some((column) => column.name === "session_id")) {
    try {
      await database.execAsync(`
        PRAGMA foreign_keys = OFF;
        BEGIN IMMEDIATE;

        DROP TABLE IF EXISTS chat_messages_migrated;
        CREATE TABLE chat_messages_migrated (
          id TEXT PRIMARY KEY NOT NULL,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
          role TEXT NOT NULL,
          content TEXT NOT NULL,
          metadata_json TEXT,
          created_at TEXT NOT NULL
        );

        INSERT OR IGNORE INTO chat_sessions(id, project_id, title, model_id, created_at, updated_at)
        SELECT 'legacy-' || project_id, project_id, '历史对话', NULL, MIN(created_at), MAX(created_at)
        FROM chat_messages
        GROUP BY project_id;

        INSERT INTO chat_messages_migrated(id, project_id, session_id, role, content, created_at)
        SELECT id, project_id, 'legacy-' || project_id, role, content, created_at
        FROM chat_messages;

        DROP TABLE chat_messages;
        ALTER TABLE chat_messages_migrated RENAME TO chat_messages;
        COMMIT;
      `);
    } catch (error) {
      await database.execAsync("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      await database.execAsync("PRAGMA foreign_keys = ON;");
    }
  }

  await database.execAsync(`
    INSERT OR IGNORE INTO chat_sessions(id, project_id, title, model_id, created_at, updated_at)
    SELECT 'legacy-' || project_id, project_id, '历史对话', NULL, MIN(created_at), MAX(created_at)
    FROM chat_messages
    WHERE session_id IS NULL OR session_id = ''
    GROUP BY project_id;

    UPDATE chat_messages
    SET session_id = 'legacy-' || project_id
    WHERE session_id IS NULL OR session_id = '';

    CREATE INDEX IF NOT EXISTS idx_chat_sessions_project_updated
      ON chat_sessions(project_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_project_created
      ON chat_messages(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_session_created
      ON chat_messages(session_id, created_at);
  `);

  const currentColumns = await database.getAllAsync<{ name: string }>("PRAGMA table_info(chat_messages)");
  if (!currentColumns.some((column) => column.name === "metadata_json")) {
    await database.execAsync("ALTER TABLE chat_messages ADD COLUMN metadata_json TEXT;");
  }
}

async function migrateProviders(database: SQLite.SQLiteDatabase): Promise<void> {
  const columns = await database.getAllAsync<{ name: string }>("PRAGMA table_info(providers)");
  if (columns.some((column) => column.name === "api_mode")) return;
  // 旧库默认按 chat/completions 调用，用户可在“模型与供应商”里逐个改成 Responses。
  await database.execAsync("ALTER TABLE providers ADD COLUMN api_mode TEXT NOT NULL DEFAULT 'chat-completions';");
}

async function migrate(database: SQLite.SQLiteDatabase): Promise<void> {
  await database.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS volumes (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      order_index INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chapters (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      volume_id TEXT NOT NULL REFERENCES volumes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      order_index INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS style_sources (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL,
      format TEXT NOT NULL,
      file_uri TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      content_hash TEXT NOT NULL UNIQUE,
      character_count INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS style_profiles (
      id TEXT PRIMARY KEY NOT NULL,
      series_id TEXT NOT NULL,
      project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
      source_id TEXT REFERENCES style_sources(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      version INTEGER NOT NULL,
      guide TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(series_id, version)
    );

    CREATE TABLE IF NOT EXISTS chapter_drafts (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
      style_profile_id TEXT REFERENCES style_profiles(id) ON DELETE SET NULL,
      ai_draft TEXT NOT NULL,
      author_revision TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS chapter_fts USING fts5(
      chapter_id UNINDEXED,
      project_id UNINDEXED,
      title,
      content,
      tokenize='unicode61'
    );

    CREATE TABLE IF NOT EXISTS providers (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_mode TEXT NOT NULL DEFAULT 'chat-completions',
      api_key_ref TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS models (
      id TEXT PRIMARY KEY NOT NULL,
      provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      model_id TEXT NOT NULL,
      temperature REAL NOT NULL DEFAULT 0.8,
      max_tokens INTEGER NOT NULL DEFAULT 4096
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      model_id TEXT REFERENCES models(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      image_path TEXT,
      is_favorited INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS world_info (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS world_info_entries (
      id TEXT PRIMARY KEY NOT NULL,
      world_info_id TEXT NOT NULL REFERENCES world_info(id) ON DELETE CASCADE,
      uid INTEGER NOT NULL,
      name TEXT NOT NULL,
      entry_order INTEGER NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      token_count INTEGER NOT NULL DEFAULT 0,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vector_chunks (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      embedding BLOB NOT NULL,
      source_updated_at TEXT NOT NULL,
      UNIQUE(source_id, chunk_index)
    );

    /*
     * 笔记按作品/卷/章三级归属：两个外键都为空是整书笔记，只有 volume_id 是卷笔记，
     * 有 chapter_id 是章笔记。外键用 SET NULL 而不是 CASCADE，
     * 这样删除章节或卷时笔记会自动上浮到上一级而不是消失；
     * 用户在删除确认框里选择"一并删除"时，由调用方先显式删除笔记。
     */
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      volume_id TEXT REFERENCES volumes(id) ON DELETE SET NULL,
      chapter_id TEXT REFERENCES chapters(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      order_index INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_volumes_project_order
      ON volumes(project_id, order_index);
    CREATE INDEX IF NOT EXISTS idx_chapters_volume_order
      ON chapters(volume_id, order_index);
    CREATE INDEX IF NOT EXISTS idx_notes_project_scope
      ON notes(project_id, volume_id, chapter_id, order_index);
    CREATE INDEX IF NOT EXISTS idx_style_sources_updated
      ON style_sources(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_style_profiles_scope_updated
      ON style_profiles(kind, project_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_style_profiles_source_version
      ON style_profiles(source_id, version DESC);
    CREATE INDEX IF NOT EXISTS idx_chapter_drafts_chapter_updated
      ON chapter_drafts(chapter_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_project_created
      ON chat_messages(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_characters_project_updated
      ON characters(project_id, updated_at);
    CREATE INDEX IF NOT EXISTS idx_world_entries_book_order
      ON world_info_entries(world_info_id, entry_order);
    CREATE INDEX IF NOT EXISTS idx_vector_chunks_project_source
      ON vector_chunks(project_id, source_type, source_id);
  `);
  await database.execAsync(`
    INSERT OR IGNORE INTO style_profiles(
      id, series_id, project_id, source_id, kind, name, version, guide, created_at, updated_at
    )
    SELECT
      'legacy-author-' || project.id,
      'author-' || project.id,
      project.id,
      NULL,
      'author',
      '我的作者文风',
      1,
      setting.value,
      project.updated_at,
      project.updated_at
    FROM projects project
    JOIN app_settings setting
      ON setting.key = 'plugin.lorn-style-evolution.guide.' || project.id
    WHERE TRIM(setting.value) <> '';

    INSERT OR IGNORE INTO app_settings(key, value)
    SELECT
      'style.activeProfile.' || project.id,
      'legacy-author-' || project.id
    FROM projects project
    JOIN style_profiles profile
      ON profile.id = 'legacy-author-' || project.id;

    DELETE FROM app_settings
    WHERE key LIKE 'plugin.lorn-style-evolution.guide.%';

    DELETE FROM chat_sessions
    WHERE model_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM models WHERE models.id = chat_sessions.model_id);
    DELETE FROM models
    WHERE NOT EXISTS (SELECT 1 FROM providers WHERE providers.id = models.provider_id);
    DELETE FROM app_settings
    WHERE key = 'activeModelId'
      AND NOT EXISTS (SELECT 1 FROM models WHERE models.id = app_settings.value);
  `);
  // 参考文风从"每轮蒸馏一份"改为"每本参考书一份"：把历史遗留的 V1/V2/V3 合并到最新一份，
  // 保留的指南已经包含前几轮结论。删除前先把引用改到保留的那份——作品活跃选择不改会静默退回
  // "不使用文风"，章节草稿的 style_profile_id 不改会被外键置空、丢掉"当时用了哪份文风"的记录。
  // 语句幂等，每次启动重跑都是空操作。
  await database.execAsync(`
    UPDATE app_settings
    SET value = (
      SELECT keep.id
      FROM style_profiles stale
      JOIN style_profiles keep ON keep.series_id = stale.series_id
      WHERE stale.id = app_settings.value
      ORDER BY keep.version DESC
      LIMIT 1
    )
    WHERE key LIKE 'style.activeProfile.%'
      AND EXISTS (
        SELECT 1 FROM style_profiles stale
        WHERE stale.id = app_settings.value AND stale.kind = 'reference'
      );

    UPDATE chapter_drafts
    SET style_profile_id = (
      SELECT keep.id
      FROM style_profiles stale
      JOIN style_profiles keep ON keep.series_id = stale.series_id
      WHERE stale.id = chapter_drafts.style_profile_id
      ORDER BY keep.version DESC
      LIMIT 1
    )
    WHERE style_profile_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM style_profiles stale
        WHERE stale.id = chapter_drafts.style_profile_id AND stale.kind = 'reference'
      );

    DELETE FROM style_profiles
    WHERE kind = 'reference'
      AND EXISTS (
        SELECT 1 FROM style_profiles newer
        WHERE newer.series_id = style_profiles.series_id
          AND newer.version > style_profiles.version
      );

    UPDATE style_profiles SET version = 1 WHERE kind = 'reference' AND version <> 1;
  `);
  // 一致性修复：expo-sqlite 的 withExclusiveTransactionAsync 会新开一条连接，那条连接上
  // PRAGMA foreign_keys 是默认关闭的，所以事务里的 ON DELETE CASCADE / SET NULL 都不会生效。
  // 历史上依赖级联的删除（删作品/卷/章/参考书）因此可能留下孤儿行：删掉参考书后文风还在
  // （选择器里显示"参考书已删除"）、删掉章节后笔记的 chapter_id 还悬着、删掉作品后卷章角色等
  // 残留。这里把孩子已经不在的行清掉，并把悬空引用改成"上浮"后的合法状态。
  // 全部语句幂等，每次启动重跑都是空操作。
  await database.execAsync(`
    -- 顺序很关键：先删父级（作品还在、但卷/世界书/会话已经失去所属的行），再按"父不存在"
    -- 清理子级，这样一次启动就能收敛；反过来做会留下要等下次启动才清掉的二级孤儿。
    DELETE FROM volumes
    WHERE NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = volumes.project_id);

    DELETE FROM chapters
    WHERE NOT EXISTS (SELECT 1 FROM volumes volume WHERE volume.id = chapters.volume_id)
       OR NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = chapters.project_id);

    DELETE FROM chapter_fts
    WHERE NOT EXISTS (SELECT 1 FROM chapters chapter WHERE chapter.id = chapter_fts.chapter_id);

    DELETE FROM chapter_drafts
    WHERE NOT EXISTS (SELECT 1 FROM chapters chapter WHERE chapter.id = chapter_drafts.chapter_id)
       OR NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = chapter_drafts.project_id);

    UPDATE chapter_drafts
    SET style_profile_id = NULL
    WHERE style_profile_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM style_profiles profile WHERE profile.id = chapter_drafts.style_profile_id);

    DELETE FROM world_info
    WHERE NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = world_info.project_id);

    DELETE FROM world_info_entries
    WHERE NOT EXISTS (SELECT 1 FROM world_info info WHERE info.id = world_info_entries.world_info_id);

    DELETE FROM characters
    WHERE NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = characters.project_id);

    DELETE FROM vector_chunks
    WHERE NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = vector_chunks.project_id);

    DELETE FROM chat_sessions
    WHERE NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = chat_sessions.project_id);

    DELETE FROM chat_messages
    WHERE NOT EXISTS (SELECT 1 FROM chat_sessions session WHERE session.id = chat_messages.session_id)
       OR NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = chat_messages.project_id);

    -- 笔记：作品没了就删；只是章节/卷没了则上浮（两个外键都为空 = 整书笔记）。
    DELETE FROM notes
    WHERE NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = notes.project_id);

    UPDATE notes
    SET chapter_id = NULL
    WHERE chapter_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM chapters chapter WHERE chapter.id = notes.chapter_id);

    UPDATE notes
    SET volume_id = NULL
    WHERE volume_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM volumes volume WHERE volume.id = notes.volume_id);

    DELETE FROM style_profiles
    WHERE kind = 'reference'
      AND (source_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM style_sources source WHERE source.id = style_profiles.source_id));

    DELETE FROM style_profiles
    WHERE kind = 'author'
      AND (project_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = style_profiles.project_id));

    -- __none__ 是"明确选择不使用文风"的哨兵值（见 NO_STYLE_PROFILE_VALUE），必须保留。
    DELETE FROM app_settings
    WHERE key LIKE 'style.activeProfile.%'
      AND value <> '__none__'
      AND NOT EXISTS (SELECT 1 FROM style_profiles profile WHERE profile.id = app_settings.value);
  `);
  await migrateChatSessions(database);
  await migrateProviders(database);
  await migrateWorkspaceFeatures(database);
}

async function ensureColumn(
  database: SQLite.SQLiteDatabase,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const columns = await database.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  if (columns.some((item) => item.name === column)) return;
  await database.execAsync(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
}

/**
 * 0.15 新增的数据：联网搜索服务、会话附件、角色关系、笔记分类、会话计划。
 * 全部语句幂等。独占事务里外键不生效（见上面的一致性修复说明），所以这里同样兜底清理孤儿行。
 */
async function migrateWorkspaceFeatures(database: SQLite.SQLiteDatabase): Promise<void> {
  await database.execAsync(`
    CREATE TABLE IF NOT EXISTS search_providers (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key_ref TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_attachments (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      format TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      character_count INTEGER NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS character_relationships (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      target_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(source_character_id, target_character_id)
    );

    CREATE TABLE IF NOT EXISTS note_categories (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      order_index INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_attachments_session
      ON chat_attachments(session_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_character_relationships_project
      ON character_relationships(project_id);
    CREATE INDEX IF NOT EXISTS idx_note_categories_project
      ON note_categories(project_id, order_index);
  `);
  await ensureColumn(database, "notes", "category_id", "TEXT");
  await ensureColumn(database, "chat_sessions", "plan_json", "TEXT");
  await ensureColumn(database, "chat_sessions", "context_summary_json", "TEXT");
  await database.execAsync(`
    DELETE FROM chat_attachments
    WHERE NOT EXISTS (SELECT 1 FROM chat_sessions session WHERE session.id = chat_attachments.session_id);

    DELETE FROM character_relationships
    WHERE NOT EXISTS (SELECT 1 FROM characters item WHERE item.id = character_relationships.source_character_id)
       OR NOT EXISTS (SELECT 1 FROM characters item WHERE item.id = character_relationships.target_character_id);

    DELETE FROM note_categories
    WHERE NOT EXISTS (SELECT 1 FROM projects project WHERE project.id = note_categories.project_id);

    UPDATE notes
    SET category_id = NULL
    WHERE category_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM note_categories category WHERE category.id = notes.category_id);
  `);
}

export function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = SQLite.openDatabaseAsync("openfic.db", {
      // FTS owns internal statements that Expo's connection cleanup can otherwise finalize twice.
      finalizeUnusedStatementsBeforeClosing: false,
    }).then(async (database) => {
      await migrate(database);
      return database;
    });
  }
  return databasePromise;
}

/**
 * 关闭当前数据库连接（恢复备份时要替换数据库文件）。
 * 先把 WAL 落盘再关；之后任何 getDatabase() 调用都会重新打开并跑迁移。
 * 思路来自社区补丁（打包一份凉皮）。
 */
export async function closeDatabase(): Promise<void> {
  const pending = databasePromise;
  if (!pending) return;
  databasePromise = null;
  const database = await pending.catch(() => null);
  if (!database) return;
  await database.execAsync("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => undefined);
  await database.closeAsync();
}

/** 校验一个候选数据库文件（恢复备份前用）：能打开、结构完整、有作品表。 */
export async function inspectDatabaseFile(databaseName: string): Promise<{ projectCount: number }> {
  const candidate = await SQLite.openDatabaseAsync(databaseName, { finalizeUnusedStatementsBeforeClosing: false });
  try {
    const check = await candidate.getFirstAsync<Record<string, string>>("PRAGMA quick_check");
    const verdict = check ? String(Object.values(check)[0] ?? "") : "";
    if (verdict.toLowerCase() !== "ok") throw new Error(`数据库完整性检查未通过：${verdict.slice(0, 120) || "无结果"}`);
    const table = await candidate.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'",
    );
    if (!table) throw new Error("这不是 OpenFicM 的数据库：缺少作品表");
    const row = await candidate.getFirstAsync<{ value: number }>("SELECT COUNT(*) AS value FROM projects");
    // 切回 DELETE 日志模式，避免候选库旁边留下 -wal/-shm 文件，随后改名时把它们落在原地。
    await candidate.execAsync("PRAGMA journal_mode = DELETE").catch(() => undefined);
    return { projectCount: row?.value ?? 0 };
  } finally {
    await candidate.closeAsync().catch(() => undefined);
  }
}
