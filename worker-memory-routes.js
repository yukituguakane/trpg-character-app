// Add this handler to the Worker after its existing helpers, then call it
// before the final Not found response.
async function authorizeMemoryOwners(env, owners, password) {
  for (const ownerId of owners) {
    const credential = await env.DB.prepare(`
      SELECT password_hash, password_salt
      FROM character_credentials
      WHERE character_id = ?
      LIMIT 1
    `).bind(ownerId).first();
    if (!credential) continue;

    const hash = await hashPassword(password, fromBase64(credential.password_salt));
    if (equalSecret(hash, credential.password_hash)) return true;
  }
  return false;
}

async function handleMemoryRequest(request, env, url) {
  const memoryPath = url.pathname.match(/^\/api\/memories(?:\/([^/]+))?$/);
  if (!memoryPath) return null;

  let id;
  try {
    id = memoryPath[1] ? decodeURIComponent(memoryPath[1]) : null;
  } catch {
    return json({ error: "思い出の品IDが不正です。" }, 400);
  }
  if (id && id.length > 200) return json({ error: "思い出の品IDが不正です。" }, 400);

  try {
    if (request.method === "GET" && !id) {
      const result = await env.DB.prepare(`
        SELECT id, title, memo, owners_json
        FROM memories
        ORDER BY created_at, id
      `).all();
      const memories = (result.results || []).map(row => ({
        id: row.id,
        title: row.title,
        memo: row.memo,
        owners: JSON.parse(row.owners_json)
      }));
      return json({ ok: true, memories });
    }

    if (request.method === "POST" && !id) {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "Invalid JSON." }, 400);
      }
      const memory = body?.memory;
      if (typeof body?.password !== "string" ||
          body.password.length < 1 || body.password.length > 1024) {
        return json({ error: "パスワードを入力してください。" }, 400);
      }
      if (!memory || typeof memory !== "object" || Array.isArray(memory) ||
          typeof memory.id !== "string" || !memory.id || memory.id.length > 200 ||
          typeof memory.title !== "string" || !memory.title.trim() ||
          memory.title.length > 200 || typeof memory.memo !== "string" ||
          memory.memo.length > 10000 || !Array.isArray(memory.owners) ||
          memory.owners.length < 1 || memory.owners.length > 4 ||
          memory.owners.some(owner => typeof owner !== "string" || !owner || owner.length > 200) ||
          new Set(memory.owners).size !== memory.owners.length) {
        return json({ error: "思い出の品のデータ形式が不正です。" }, 400);
      }
      const serialized = JSON.stringify(memory);
      if (serialized.length > 20000) return json({ error: "データ量が大きすぎます。" }, 413);

      const placeholders = memory.owners.map(() => "?").join(",");
      const characters = await env.DB.prepare(
        `SELECT id FROM characters WHERE id IN (${placeholders})`
      ).bind(...memory.owners).all();
      if ((characters.results || []).length !== memory.owners.length) {
        return json({ error: "取得者に存在しないキャラクターが含まれています。" }, 400);
      }
      if (!await authorizeMemoryOwners(env, memory.owners, body.password)) {
        return json({ error: "取得者のパスワードが違います。" }, 401);
      }

      await env.DB.prepare(`
        INSERT INTO memories (id, title, memo, owners_json)
        VALUES (?, ?, ?, ?)
      `).bind(memory.id, memory.title.trim(), memory.memo, JSON.stringify(memory.owners)).run();
      return json({ ok: true });
    }

    if ((request.method === "PUT" || request.method === "DELETE") && id) {
      const current = await env.DB.prepare(
        "SELECT owners_json FROM memories WHERE id = ? LIMIT 1"
      ).bind(id).first();
      if (!current) return json({ error: "思い出の品が見つかりません。" }, 404);
      const currentOwners = JSON.parse(current.owners_json);
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: "Invalid JSON." }, 400);
      }
      if (typeof body?.password !== "string" ||
          body.password.length < 1 || body.password.length > 1024) {
        return json({ error: "パスワードを入力してください。" }, 400);
      }
      if (!await authorizeMemoryOwners(env, currentOwners, body.password)) {
        return json({ error: "取得者のパスワードが違います。" }, 401);
      }

      if (request.method === "DELETE") {
        await env.DB.prepare("DELETE FROM memories WHERE id = ?").bind(id).run();
        return json({ ok: true });
      }

      const memory = body.memory;
      if (!memory || typeof memory !== "object" || Array.isArray(memory) ||
          typeof memory.title !== "string" || !memory.title.trim() ||
          memory.title.length > 200 || typeof memory.memo !== "string" ||
          memory.memo.length > 10000 || !Array.isArray(memory.owners) ||
          memory.owners.length < 1 || memory.owners.length > 4 ||
          memory.owners.some(owner => typeof owner !== "string" || !owner || owner.length > 200) ||
          new Set(memory.owners).size !== memory.owners.length) {
        return json({ error: "思い出の品のデータ形式が不正です。" }, 400);
      }
      const placeholders = memory.owners.map(() => "?").join(",");
      const characters = await env.DB.prepare(
        `SELECT id FROM characters WHERE id IN (${placeholders})`
      ).bind(...memory.owners).all();
      if ((characters.results || []).length !== memory.owners.length) {
        return json({ error: "取得者に存在しないキャラクターが含まれています。" }, 400);
      }
      const serialized = JSON.stringify(memory);
      if (serialized.length > 20000) return json({ error: "データ量が大きすぎます。" }, 413);

      await env.DB.prepare(`
        UPDATE memories
        SET title = ?, memo = ?, owners_json = ?, updated_at = datetime('now')
        WHERE id = ?
      `).bind(memory.title.trim(), memory.memo, JSON.stringify(memory.owners), id).run();
      return json({ ok: true });
    }

    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    console.error("Memory API failed:", error);
    if (error instanceof URIError) return json({ error: "思い出の品IDが不正です。" }, 400);
    if (request.method === "POST" && error instanceof Error &&
        error.message.includes("UNIQUE constraint failed")) {
      return json({ error: "思い出の品IDが重複しています。再度お試しください。" }, 409);
    }
    return json({ error: "思い出の品を処理できませんでした。" }, 500);
  }
}
