import { GIFTS } from './gifts.js';

// Beresta talks to the bot with inline queries, so it needs no address of this service:
//   beresta1 buy <gift>   -> article "buy:<order>", its description is the slug of the bill
//   beresta1 take <order> -> the gift itself, only for the person who paid, until it is sent
//   beresta1 left         -> articles "left:<order>:<gift>" that are paid and not sent yet
// The bot never learns who gets the gift or what is written with it.
const MARK = 'beresta1 ';
const DAY = 86400000;
const HOME = 'https://github.com/pcdll1337/beresta/releases/latest';

const id = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('');
const ru = user => /^(ru|be|uk|kk)/.test(user?.language_code || '');

export class Shop {
	constructor(store, telegram, files, now = Date.now) {
		Object.assign(this, { store, telegram, files, now });
	}

	async update(u) {
		if (u.inline_query) return this.query(u.inline_query);
		if (u.pre_checkout_query) return this.check(u.pre_checkout_query);
		if (u.chosen_inline_result) return this.sent(u.chosen_inline_result);
		if (u.callback_query) return this.button(u.callback_query);
		if (u.message?.successful_payment) return this.paid(u.message);
		if (u.message?.text && u.message.chat.type === 'private') return this.text(u.message);
	}

	async query(q) {
		const t = (a, b) => ru(q.from) ? a : b;
		const answer = (results, button) => this.telegram('answerInlineQuery', { inline_query_id: q.id, results, is_personal: true, cache_time: 0, ...(button && { button }) });
		const note = (key, title, more) => ({ type: 'article', id: key, title, input_message_content: { message_text: t('Подарки Beresta отправляются из приложения Beresta: ', 'Beresta gifts are sent from the Beresta app: ') + HOME }, ...more });
		if (!q.query.startsWith(MARK)) return answer([], { text: t('Подарки отправляются из Beresta', 'Gifts are sent from Beresta'), start_parameter: 'hello' });
		const [what, key] = q.query.slice(MARK.length).split(' ');
		if (what === 'buy' && Object.hasOwn(GIFTS, key)) {
			const order = await this.order(q.from, key);
			return answer([note('buy:' + order.id, t(GIFTS[key].ru, GIFTS[key].en), { description: order.slug })]);
		}
		if (what === 'take') {
			const order = key && await this.store.get('order:' + key);
			if (!order || order.user !== q.from.id) return answer([note('none', '-')]);
			if (order.state !== 'paid') return answer([note(order.state === 'new' ? 'wait' : order.state, '-')]);
			const file = await this.store.get('file:' + order.gift);
			return answer([{
				type: 'mpeg4_gif', id: 'gift:' + order.id, title: GIFTS[order.gift].ru, caption: this.caption(order, ru(q.from)), parse_mode: 'HTML',
				...(file ? { mpeg4_file_id: file } : { mpeg4_url: `${this.files}/${order.gift}.mp4`, thumbnail_url: `${this.files}/${order.gift}.mp4`, thumbnail_mime_type: 'video/mp4', mpeg4_width: 512, mpeg4_height: 512 }),
				reply_markup: { inline_keyboard: [[{ text: t('О подарке', 'About this gift'), url: `https://t.me/${await this.name()}?start=g_${order.id}` }]] },
			}]);
		}
		if (what === 'left') {
			const orders = await this.left(q.from.id);
			return answer(orders.slice(0, 50).map(o => note(`left:${o.id}:${o.gift}`, t(GIFTS[o.gift].ru, GIFTS[o.gift].en))));
		}
		return answer([note('none', '-')]);
	}

	caption(order, russian) {
		const gift = GIFTS[order.gift];
		return `<b>${russian ? gift.ru : gift.en}</b> № ${order.number}\n${russian ? 'Подарок из Beresta' : 'A gift from Beresta'}`;
	}

	// One open bill per person and gift, so that repeated taps make no new ones.
	async order(user, gift) {
		const key = `open:${user.id}:${gift}`, price = GIFTS[gift].price;
		const open = await this.store.get(key), old = open && await this.store.get('order:' + open);
		if (old && old.state === 'new' && old.price === price && this.now() - old.made < DAY) return old;
		const order = { id: id(), gift, user: user.id, price, state: 'new', made: this.now() };
		const link = await this.telegram('createInvoiceLink', {
			title: ru(user) ? GIFTS[gift].ru : GIFTS[gift].en,
			description: ru(user) ? 'Подарок из Beresta. Придёт в чат от вашего имени.' : 'A gift from Beresta. It is sent to the chat from you.',
			payload: order.id, currency: 'XTR', provider_token: '', prices: [{ label: GIFTS[gift].en, amount: price }],
		});
		order.slug = link.replace(/^.*(\$|\/invoice\/)/, '');
		await this.store.put('order:' + order.id, order);
		await this.store.put(key, order.id);
		return order;
	}

	async check(q) {
		const order = await this.store.get('order:' + q.invoice_payload), russian = ru(q.from);
		const error = !order || order.state !== 'new' || this.now() - order.made > 2 * DAY ? (russian ? 'Счёт устарел. Выберите подарок ещё раз.' : 'This bill is outdated. Please choose the gift again.')
			: order.user !== q.from.id ? (russian ? 'Этот счёт выписан другому человеку.' : 'This bill belongs to another person.')
			: q.currency !== 'XTR' || q.total_amount !== order.price ? (russian ? 'Сумма не совпала. Выберите подарок ещё раз.' : 'Wrong amount. Please choose the gift again.') : '';
		return this.telegram('answerPreCheckoutQuery', { pre_checkout_query_id: q.id, ok: !error, ...(error && { error_message: error }) });
	}

	// Telegram repeats an update it got no answer to, so nothing here may count twice.
	async paid(m) {
		const pay = m.successful_payment, order = await this.store.get('order:' + pay.invoice_payload);
		if (!order) return this.telegram('refundStarPayment', { user_id: m.from.id, telegram_payment_charge_id: pay.telegram_payment_charge_id });
		if (order.state !== 'new') return order.charge === pay.telegram_payment_charge_id ? null : this.telegram('refundStarPayment', { user_id: m.from.id, telegram_payment_charge_id: pay.telegram_payment_charge_id });
		order.number = (await this.store.get('count:' + order.gift) || 0) + 1;
		Object.assign(order, { state: 'paid', charge: pay.telegram_payment_charge_id, paid: this.now() });
		await this.store.put('count:' + order.gift, order.number);
		await this.store.put('order:' + order.id, order);
		await this.store.put(`left:${order.user}:${order.id}`, 1);
		await this.store.delete(`open:${order.user}:${order.gift}`);
	}

	async sent(r) {
		const order = r.result_id.startsWith('gift:') && await this.store.get('order:' + r.result_id.slice(5));
		if (!order || order.state !== 'paid' || order.user !== r.from.id) return;
		Object.assign(order, { state: 'sent', sent: this.now() });
		await this.store.put('order:' + order.id, order);
		await this.store.delete(`left:${order.user}:${order.id}`);
	}

	async left(user) {
		const keys = [...(await this.store.list({ prefix: `left:${user}:` })).keys()];
		return Promise.all(keys.map(k => this.store.get('order:' + k.split(':')[2])));
	}

	async refund(order) {
		if (order.state !== 'paid' && order.state !== 'sent') return false;
		await this.telegram('refundStarPayment', { user_id: order.user, telegram_payment_charge_id: order.charge });
		order.state = 'refunded';
		await this.store.put('order:' + order.id, order);
		await this.store.delete(`left:${order.user}:${order.id}`);
		return true;
	}

	async button(q) {
		const order = q.data?.startsWith('back:') && await this.store.get('order:' + q.data.slice(5));
		const done = order && order.user === q.from.id && order.state === 'paid' && await this.refund(order);
		return this.telegram('answerCallbackQuery', { callback_query_id: q.id, show_alert: true, text: done ? (ru(q.from) ? 'Звёзды вернулись на ваш счёт.' : 'Your Stars are back.') : (ru(q.from) ? 'Этот подарок уже отправлен или возвращён.' : 'This gift is already sent or refunded.') });
	}

	async text(m) {
		const t = (a, b) => ru(m.from) ? a : b, owner = await this.store.get('owner');
		const say = (text, more) => this.telegram('sendMessage', { chat_id: m.chat.id, text, link_preview_options: { is_disabled: true }, ...more });
		const [command, arg] = m.text.split(/\s+/);
		if (command === '/start' && arg?.startsWith('own_')) {
			if (owner || arg !== 'own_' + await this.store.get('claim')) return say(t('Ссылка уже не действует.', 'This link no longer works.'));
			await this.store.put('owner', m.from.id);
			for (const gift of Object.keys(GIFTS)) {
				const r = await this.telegram('sendAnimation', { chat_id: m.chat.id, animation: `${this.files}/${gift}.mp4`, caption: `${GIFTS[gift].ru}: ${GIFTS[gift].price}` });
				if (r?.animation?.file_id) await this.store.put('file:' + gift, r.animation.file_id);
			}
			return say('Готово: подарки подключены, вы владелец.\n/stats сколько продано\n/refund <номер заказа> вернуть звёзды\nОтветьте на сообщение покупателя, и он получит ваш ответ.');
		}
		if (command === '/start' && arg?.startsWith('g_')) {
			const order = await this.store.get('order:' + arg.slice(2));
			if (!order || !order.number) return say(t('Такого подарка нет.', 'There is no such gift.'));
			if (order.state === 'refunded') return say(t('За этот подарок вернули звёзды, он больше не действует.', 'This gift was refunded and is no longer valid.'));
			return say(`${this.caption(order, ru(m.from))}\n\n${t('Настоящий подарок. Такие дарят только из Beresta, неофициального клиента Telegram. Подарить в ответ: ', 'A genuine gift. These are sent only from Beresta, an unofficial Telegram client. Send one back: ')}${HOME}`, { parse_mode: 'HTML' });
		}
		if (m.from.id === owner) {
			if (command === '/stats') {
				let lines = [], stars = 0;
				for (const gift of Object.keys(GIFTS)) { const n = await this.store.get('count:' + gift) || 0; if (n) lines.push(`${GIFTS[gift].ru}: ${n}`); }
				for (const o of (await this.store.list({ prefix: 'order:' })).values()) if (o.state === 'paid' || o.state === 'sent') stars += o.price;
				return say((lines.join('\n') || 'Пока ничего не продано.') + `\n\nЗвёзд за вычетом возвратов: ${stars}`);
			}
			if (command === '/refund') { const o = arg && await this.store.get('order:' + arg); return say(o && await this.refund(o) ? 'Звёзды возвращены.' : 'Такого оплаченного заказа нет.'); }
			const asked = m.reply_to_message && await this.store.get('ask:' + m.reply_to_message.message_id);
			if (asked) { await this.telegram('sendMessage', { chat_id: asked, text: m.text }); return say('Отправлено.'); }
		}
		if (command === '/terms') return say(t('Подарок из Beresta это картинка с движением, которая уходит в выбранный чат от вашего имени. Оплата только звёздами Telegram. Неотправленный подарок можно вернуть в любой момент: /paysupport. Отправленный возвращается, если он не дошёл или пришёл с ошибкой. Денежной ценности подарок не имеет. Продавец не Telegram, по вопросам оплаты пишите сюда, поддержка Telegram не поможет.', 'A Beresta gift is an animated picture sent to the chat you choose, from you. Payment is in Telegram Stars only. A gift that is not sent can be refunded at any time: /paysupport. A sent one is refunded if it did not arrive or arrived broken. Gifts have no monetary value. The seller is not Telegram: ask here about payments, Telegram support cannot help.'));
		if (command === '/paysupport') {
			const orders = await this.left(m.from.id);
			return say(t('Опишите проблему одним сообщением, владелец ответит здесь.', 'Describe the problem in one message, the owner will answer here.') + (orders.length ? t('\n\nНеотправленные подарки можно вернуть сразу:', '\n\nGifts that are not sent can be refunded right away:') : ''),
				orders.length ? { reply_markup: { inline_keyboard: orders.slice(0, 20).map(o => [{ text: `${t('Вернуть', 'Refund')}: ${t(GIFTS[o.gift].ru, GIFTS[o.gift].en)}, ${o.price}`, callback_data: 'back:' + o.id }]) } } : {});
		}
		if (command.startsWith('/') || !owner || m.from.id === owner) return say(t('Здесь живут подарки Beresta. Чтобы подарить, откройте в Beresta меню чата и нажмите «Подарок Beresta».\n\n/paysupport вопрос об оплате\n/terms условия\nСкачать Beresta: ', 'Beresta gifts live here. To send one, open the chat menu in Beresta and choose “Beresta gift”.\n\n/paysupport payment help\n/terms terms\nGet Beresta: ') + HOME);
		const last = (await this.store.list({ prefix: 'order:' })).values(), own = [...last].filter(o => o.user === m.from.id && o.charge).slice(-5);
		const asked = await this.telegram('sendMessage', { chat_id: owner, text: `Вопрос от ${m.from.first_name || ''} (${m.from.id}):\n${m.text.slice(0, 3000)}${own.map(o => `\n${GIFTS[o.gift].ru}, ${o.state}: ${o.id}`).join('')}` });
		if (asked?.message_id) await this.store.put('ask:' + asked.message_id, m.chat.id);
		return say(t('Передал владельцу. Ответ придёт сюда.', 'Passed to the owner. The answer will come here.'));
	}

	async name() {
		let name = await this.store.get('name');
		if (!name) { name = (await this.telegram('getMe', {})).username; await this.store.put('name', name); }
		return name;
	}

	// Turns on everything the bot needs; safe to repeat.
	async setup(address, secret) {
		const done = await this.store.get('setup');
		if (await this.store.get('owner') && done && this.now() - done < 3600000) return '';
		await this.store.put('setup', this.now());
		await this.telegram('setWebhook', { url: address + '/hook', secret_token: secret, allowed_updates: ['message', 'inline_query', 'chosen_inline_result', 'pre_checkout_query', 'callback_query'] });
		await this.telegram('setMySettings', { supports_inline_queries: true, inline_feedback_share_denominator: 1, can_join_groups: false });
		await this.telegram('setMyCommands', { commands: [{ command: 'paysupport', description: 'Вопрос об оплате' }, { command: 'terms', description: 'Условия' }] });
		await this.telegram('setMyDescription', { description: 'Подарки Beresta за звёзды. Дарят их из приложения Beresta, а открываются они в любом Telegram.' });
		if (await this.store.get('owner')) return '';
		let claim = await this.store.get('claim');
		if (!claim) await this.store.put('claim', claim = id());
		return `https://t.me/${await this.name()}?start=own_${claim}`;
	}

	async clean() {
		for (const [key, o] of await this.store.list({ prefix: 'order:' })) if (o.state === 'new' && this.now() - o.made > 3 * DAY) await this.store.delete(key);
	}
}
