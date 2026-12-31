// The few pages a person sees while connecting. No scripts.
const HEAD = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://claude.ai" };
const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (title: string, body: string, status = 200) =>
	new Response(
		`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui;margin:0;min-height:100vh;display:grid;place-items:center}main{width:min(22rem,88vw)}form{display:flex;gap:.6rem}h1{font-size:1.5rem;margin:0}button{font:inherit;padding:.7rem 1rem;border-radius:.5rem;border:1px solid GrayText;background:none;color:inherit}button.yes{background:#17635f;border-color:#17635f;color:#fff;font-weight:600;flex:1}</style>
<main><h1>${title}</h1>${body}</main></html>`,
		{ status, headers: HEAD },
	);

export const consentPage = (query: string, name: string) =>
	page(
		"Connect Cambot",
		`<p>Claude will be able to read your notes and change your tasks.</p><p>You’re signed in as <strong>${safe(name)}</strong>, and will go back to claude.ai.</p>
<form method="post" action="/consent"><input type="hidden" name="query" value="${safe(query)}"><button class="yes" name="answer" value="yes">Connect</button><button name="answer" value="no">Cancel</button></form>`,
	);
export const deniedPage = (notOwner: boolean) =>
	notOwner
		? page("Not your Cambot", "<p>That GitHub account isn’t allowed here. If you have another one, switch to it on GitHub, then connect again from Claude.</p>", 403)
		: page("That didn’t work", "<p>Go back to Claude and connect again.</p>", 400);
