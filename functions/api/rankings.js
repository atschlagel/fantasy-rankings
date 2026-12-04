function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    }
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  const kv = env.RANKINGS_KV;

  if (!kv) {
    return json({ error: "KV binding RANKINGS_KV is missing." }, 500);
  }

  // Normal Password Check
  if (env.APP_PASSWORD && request.headers.get("x-app-password") !== env.APP_PASSWORD) {
    return json({ error: "Unauthorized" }, 401);
  }

  const url = new URL(request.url);

  // GET / POST MASTER LIST
  if (url.searchParams.get("master")) {
    if (request.method === "GET") {
      const val = await kv.get("ranking:master", { type: "json" });
      return json(val || {});
    }
    if (request.method === "POST") {
      const adminPw = request.headers.get("x-admin-password");
      if (!env.ADMIN_PASSWORD || adminPw !== env.ADMIN_PASSWORD) {
        return json({ error: "Unauthorized" }, 403);
      }
      const body = await request.json();
      await kv.put("ranking:master", JSON.stringify(body));
      return json({ ok: true });
    }
  }

  // DELETE (Admin Only)
  if (request.method === "DELETE") {
    const adminPw = request.headers.get("x-admin-password");
    if (!env.ADMIN_PASSWORD || adminPw !== env.ADMIN_PASSWORD) {
      return json({ error: "Unauthorized: Admin password required." }, 403);
    }

    // Delete a specific user
    const targetUid = url.searchParams.get("uid");
    if (targetUid) {
      await kv.delete("ranking:" + targetUid);
      return json({ ok: true, message: "Deleted " + targetUid });
    }

    // Delete everyone except 'keep'
    const keep = (url.searchParams.get("keep") || "").slice(0, 64);
    const list = await kv.list({ prefix: "ranking:", limit: 1000 });
    for (const key of list.keys) {
      if (key.name !== "ranking:master" && (!keep || key.name !== "ranking:" + keep)) {
        await kv.delete(key.name);
      }
    }
    return json({ ok: true, message: "Deleted rankings." });
  }

  if (request.method === "GET") {
    const requester = (url.searchParams.get("uid") || "").slice(0, 64);
    const list = await kv.list({ prefix: "ranking:", limit: 1000 });
    const out = {};

    for (const key of list.keys) {
      const id = key.name.slice("ranking:".length);
      const val = await kv.get(key.name, { type: "json" });
      if (!val) continue;

      if (id === requester || id === "master") {
        out[id] = val;
      } else {
        out[id] = {
          v: val.v, name: val.name, redraft: val.redraft,
          dynasty: val.dynasty, pub: val.pub, uAt: val.uAt
        };
      }
    }
    return json(out);
  }

  if (request.method === "POST") {
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: "Invalid JSON" }, 400); }

    const uid = String(body.uid || "").replace(/[^a-zA-Z0-9\-_]/g, "").slice(0, 64);
    if (uid.length < 3) return json({ error: "Sync key must be at least 3 characters" }, 400);

    const d = body.data || {};
    const record = {
      v: 4,
      name: String(d.name || "").slice(0, 40),
      redraft: Array.isArray(d.redraft) ? d.redraft.slice(0, 400) : [],
      dynasty: Array.isArray(d.dynasty) ? d.dynasty.slice(0, 400) : [],
      pt: d.pt && typeof d.pt === "object" ? d.pt : {},
      pub: { redraft: !!(d.pub && d.pub.redraft), dynasty: !!(d.pub && d.pub.dynasty) },
      uAt: Date.now()
    };

    const payload = JSON.stringify(record);
    if (payload.length > 200000) return json({ error: "Rankings are too large to save" }, 413);

    await kv.put("ranking:" + uid, payload);
    return json({ ok: true });
  }

  return json({ error: "Method not allowed" }, 405);
}
