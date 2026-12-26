import { DurableObject } from 'cloudflare:workers';
import { Shop } from './shop.js';

const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(b => b.toString(16).padStart(2, '0')).join('');

// One object keeps all the orders and handles updates one by one, so numbers never repeat.
export class GiftShop extends DurableObject {
	shop(address) {
		return new Shop(this.ctx.storage, async (method, body) => {
			const r = await (await fetch(`https://api.telegram.org/bot${this.env.BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
			if (!r.ok) throw new Error(`${method}: ${r.description}`);
			return r.result;
		}, address);
	}
	async handle(address, update) {
		if (!await this.ctx.storage.getAlarm()) await this.ctx.storage.setAlarm(Date.now() + 86400000);
		this.queue = (this.queue || Promise.resolve()).catch(() => {}).then(() => this.shop(address).update(update));
		await this.queue;
	}
	setup(address, secret) { return this.shop(address).setup(address, secret); }
	async alarm() { await this.shop('').clean(); await this.ctx.storage.setAlarm(Date.now() + 86400000); }
}

export default {
	async fetch(request, env) {
		if (!env.BOT_TOKEN) return new Response('Нет секрета BOT_TOKEN. Добавьте его в настройках этого Worker.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
		const url = new URL(request.url), secret = await hash('beresta-gifts ' + env.BOT_TOKEN), shop = env.SHOP.get(env.SHOP.idFromName('shop'));
		if (url.pathname === '/hook' && request.method === 'POST') {
			if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return new Response('', { status: 403 });
			const update = await request.json();
			try { await shop.handle(url.origin, update); } catch (e) { console.error(String(e)); if (update.message?.successful_payment) return new Response('', { status: 500 }); }
			return new Response('ok');
		}
		if (url.pathname !== '/') return new Response('', { status: 404 });
		const link = await shop.setup(url.origin, secret);
		return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Beresta</title><body style="font:18px/1.5 system-ui;max-width:32em;margin:15vh auto;padding:0 1em"><h1>Подарки Beresta работают</h1>${link ? `<p><a href="${link}">Стать владельцем: откройте бота и нажмите «Старт»</a></p>` : ''}`, { headers: { 'content-type': 'text/html; charset=utf-8' } });
	},
};
