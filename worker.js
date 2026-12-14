import { randomBytes, scryptSync } from "node:crypto";
import { DurableObject } from "cloudflare:workers";
import { FleetPresence } from "./live.js";

export class FleetRoom extends DurableObject {
  fleet=new FleetPresence();
  update(id,point) { this.fleet.update(id,point); }
  list() { return this.fleet.list(); }
}

import { dispatch } from "./api.js";
import { verifyTurnstile } from "./security.js";
import { cleanup } from "./privacy.js";
import guide from "./tracker/README.md";

function passwordHash(password, salt = randomBytes(16).toString("hex")) {
  return salt + ":" + scryptSync(password, salt, 32).toString("hex");
}

async function receipts(env) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return;
  const { results } = await env.DB.prepare(
    `SELECT uid,email FROM registration_mail
    JOIN users ON users.id=uid WHERE status='pending' ORDER BY uid LIMIT 5`,
  ).all();
  for (const { uid, email } of results) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": "registration-" + uid,
      },
      body: JSON.stringify({
        from: env.MAIL_FROM,
        to: [email],
        subject: "NorrFood Express registration received",
        text: "We received your driver registration. An administrator will review it before you can sign in. If you did not register, you can ignore this message.",
      }),
    });
    if (response.ok)
      await env.DB.prepare("DELETE FROM registration_mail WHERE uid=?")
        .bind(uid)
        .run();
    else console.error("Email delivery failed", response.status);
  }
}

export default {
  async scheduled(event, env) {
    if (event.cron === "17 2 * * *")
      return cleanup((sql,...args)=>env.DB.prepare(sql).bind(...args).run());
    await receipts(env);
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/tracker-guide") return new Response(guide);
    const headers = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    const reply = (value, status = 200) =>
      Response.json(value, { status, headers });
    try {
      let data = {};
      if (request.method === "POST") {
        if (
          !request.headers.get("content-type")?.startsWith("application/json")
        )
          return reply({ error: "JSON required." }, 415);
        const chunks = [];
        let size = 0;
        for await (const chunk of request.body || []) {
          size += chunk.length;
          if (size > 16384) return reply({ error: "Request too large." }, 413);
          chunks.push(chunk);
        }
        try {
          data = JSON.parse(Buffer.concat(chunks).toString());
        } catch {
          return reply({ error: "Invalid JSON." }, 400);
        }
        if (!data || typeof data !== "object" || Array.isArray(data))
          return reply({ error: "Invalid request." }, 400);
      }
      const statement = (sql, args) => env.DB.prepare(sql).bind(...args);
      return await dispatch({
        verifyHuman: (token,action) => verifyTurnstile(env.TURNSTILE_SECRET,url.hostname,token,action,request.headers.get("CF-Connecting-IP")),
        get: (sql, ...args) => statement(sql, args).first(),
        all: async (sql, ...args) => (await statement(sql, args).all()).results,
        run: async (sql, ...args) => (await statement(sql, args).run()).meta,
        fleet:["/api/live","/api/map"].includes(url.pathname) ? env.FLEET.getByName("dispatch") : undefined,
        route: request.method + " " + url.pathname,
        data,
        headers: Object.fromEntries(request.headers),
        address: request.headers.get("CF-Connecting-IP"),
        secure: url.protocol === "https:",
        setHeader: (key, value) => headers.set(key, value),
        reply,
        passwordHash,
        smtp: Boolean(env.RESEND_API_KEY && env.MAIL_FROM),
        factorKey: env.AUTH_FACTOR_KEY?.trim(),
        background: task => ctx.waitUntil(task),
        sendCode: env.RESEND_API_KEY && env.MAIL_FROM && (async (to, subject, text) => {
          const response = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
            body: JSON.stringify({from: env.MAIL_FROM, to: [to], subject, text}),
          });
          if (!response.ok) throw new Error("Security email delivery failed.");
        }),
        deliverConfirmations: () => ctx.waitUntil(receipts(env)),
      });
    } catch (error) {
      if (!error.status) console.error(error.message);
      return reply(
        { error: error.status ? error.message : "Server error." },
        error.status || 500,
      );
    }
  },
};
