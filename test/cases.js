(async () => {
	const lines = []; let bad = 0;
	const is = (name, ok, more = '') => { if (!ok) bad++; lines.push((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : ' ' + JSON.stringify(more))); };
	class Store { m = new Map(); async get(k) { const v = this.m.get(k); return v === undefined ? undefined : structuredClone(v); } async put(k, v) { this.m.set(k, structuredClone(v)); } async delete(k) { return this.m.delete(k); } async list({ prefix }) { return new Map([...this.m].filter(([k]) => k.startsWith(prefix)).sort().map(([k, v]) => [k, structuredClone(v)])); } }
	let calls = [], clock = 1e12, mid = 100;
	const tg = async (method, body) => { calls.push([method, body]); return { createInvoiceLink: () => 'https://t.me/$inv' + calls.length, getMe: () => ({ username: 'TestGiftBot' }), sendAnimation: () => ({ animation: { file_id: 'F' + body.animation } }), sendMessage: () => ({ message_id: ++mid }) }[method]?.() ?? true; };
	const store = new Store(), shop = new Shop(store, tg, 'https://x', () => clock);
	const last = m => calls.filter(c => c[0] === m).at(-1)?.[1], count = m => calls.filter(c => c[0] === m).length;
	const A = { id: 1, language_code: 'ru', first_name: 'А' }, B = { id: 2, language_code: 'en', first_name: 'B' }, O = { id: 9, language_code: 'ru' };
	const ask = async (from, query) => { await shop.update({ inline_query: { id: 'q', from, query } }); return last('answerInlineQuery'); };
	const text = (from, text, more) => shop.update({ message: { from, chat: { id: from.id, type: 'private' }, text, ...more } });
	const pay = (from, order, charge = 'C' + order) => shop.update({ message: { from, chat: { id: from.id, type: 'private' }, successful_payment: { invoice_payload: order, telegram_payment_charge_id: charge, currency: 'XTR', total_amount: 50 } } });
	const check = async (from, order, sum = 50, currency = 'XTR') => { await shop.update({ pre_checkout_query: { id: 'p', from, invoice_payload: order, currency, total_amount: sum } }); return last('answerPreCheckoutQuery'); };

	const link = await shop.setup('https://x', 's');
	is('setup gives the owner link and turns inline mode on', link.startsWith('https://t.me/TestGiftBot?start=own_') && last('setMySettings').supports_inline_queries && last('setWebhook').secret_token === 's');
	await text(B, '/start own_wrong'); is('a wrong owner link does nothing', !await store.get('owner'));
	await text(O, '/start ' + link.split('=')[1]); is('owner is set, clips are saved', await store.get('owner') === 9 && await store.get('file:bear') === 'Fhttps://x/bear.mp4' && count('sendAnimation') === 8);
	await text(B, '/start ' + link.split('=')[1]); is('the owner link works once', await store.get('owner') === 9);

	let r = await ask(A, 'bear'); is('a person typing in Telegram gets nothing to send', r.results.length === 0 && r.button.text.includes('Beresta'));
	r = await ask(A, 'beresta1 buy nothing'); is('unknown gift', r.results[0].id === 'none');
	r = await ask(A, 'beresta1 buy __proto__'); is('odd gift name', r.results[0].id === 'none');
	const bills0 = calls.length + 1; r = await ask(A, 'beresta1 buy bear'); const order = r.results[0].id.slice(4);
	is('a bill for the bear', r.is_personal && r.results[0].description === 'inv' + bills0 && last('createInvoiceLink').currency === 'XTR' && last('createInvoiceLink').prices[0].amount === 50, r);
	const bills = count('createInvoiceLink'); r = await ask(A, 'beresta1 buy bear'); is('a second tap gives the same bill', r.results[0].id === 'buy:' + order && count('createInvoiceLink') === bills);
	is('not paid: wait', (await ask(A, 'beresta1 take ' + order)).results[0].id === 'wait');
	is('someone else cannot pay it', !(await check(B, order)).ok); is('wrong sum', !(await check(A, order, 1)).ok); is('wrong currency', !(await check(A, order, 50, 'USD')).ok);
	is('unknown bill', !(await check(A, 'zzz')).ok); is('right person can pay', (await check(A, order)).ok);
	await pay(A, order); await pay(A, order); is('payment counts once', (await store.get('order:' + order)).number === 1 && await store.get('count:bear') === 1 && count('refundStarPayment') === 0);
	await pay(A, order, 'other'); is('a second charge for the same bill is returned', count('refundStarPayment') === 1 && last('refundStarPayment').telegram_payment_charge_id === 'other');
	is('a paid bill cannot be paid again', !(await check(A, order)).ok);
	is('someone else cannot take it', (await ask(B, 'beresta1 take ' + order)).results[0].id === 'none');
	is('it is in the list of unsent ones', (await ask(A, 'beresta1 left')).results.map(x => x.id).join() === `left:${order}:bear` && (await ask(B, 'beresta1 left')).results.length === 0);
	r = (await ask(A, 'beresta1 take ' + order)).results[0]; is('the buyer gets the gift', r.type === 'mpeg4_gif' && r.mpeg4_file_id === 'Fhttps://x/bear.mp4' && r.caption.includes('№ 1') && r.reply_markup.inline_keyboard[0][0].url === 'https://t.me/TestGiftBot?start=g_' + order, r);
	await shop.update({ chosen_inline_result: { result_id: 'gift:' + order, from: B } }); is('someone else cannot mark it as sent', (await store.get('order:' + order)).state === 'paid');
	await shop.update({ chosen_inline_result: { result_id: 'gift:' + order, from: A } });
	is('after sending it cannot be taken again', (await ask(A, 'beresta1 take ' + order)).results[0].id === 'sent' && (await ask(A, 'beresta1 left')).results.length === 0);
	await text(B, '/start g_' + order); is('the friend sees it is genuine', last('sendMessage').text.includes('genuine') && last('sendMessage').text.includes('№ 1'));
	await text(B, '/start g_zzz'); is('a made-up gift is not genuine', last('sendMessage').text.includes('no such gift'));

	r = await ask(B, 'beresta1 buy bear'); const second = r.results[0].id.slice(4); await pay(B, second); is('the next one gets the next number', (await store.get('order:' + second)).number === 2);
	await text(B, '/paysupport'); is('an unsent gift can be returned', last('sendMessage').reply_markup.inline_keyboard[0][0].callback_data === 'back:' + second);
	const back = async from => { await shop.update({ callback_query: { id: 'c', from, data: 'back:' + second } }); };
	const refunds = count('refundStarPayment'); await back(A); is('nobody else can return it', count('refundStarPayment') === refunds);
	await back(B); await back(B); is('Stars come back once', count('refundStarPayment') === refunds + 1 && last('refundStarPayment').user_id === 2);
	is('a returned gift cannot be sent', (await ask(B, 'beresta1 take ' + second)).results[0].id === 'refunded');
	await text(A, '/refund ' + order); is('only the owner can use /refund', (await store.get('order:' + order)).state === 'sent');
	await text(A, 'Не дошло'); const q = last('sendMessage'); is('the question reaches the owner before the answer', calls.at(-2)[1].chat_id === 9 && calls.at(-2)[1].text.includes(order));
	await text(O, 'Помогу', { reply_to_message: { message_id: mid - 1 } }); is('the answer reaches the buyer', calls.at(-2)[1].chat_id === 1 && calls.at(-2)[1].text === 'Помогу', calls.at(-2));
	await text(O, '/stats'); is('statistics', last('sendMessage').text.includes('Медведь Миша: 2') && last('sendMessage').text.includes('возвратов: 50'), last('sendMessage').text);
	await text(O, '/refund ' + order); is('the owner can return a sent one', (await store.get('order:' + order)).state === 'refunded');
	await text(B, '/start g_' + order); is('a refunded gift says so', last('sendMessage').text.includes('refunded'));
	r = await ask(A, 'beresta1 buy fox'); const old = r.results[0].id.slice(4); clock += 4 * 86400000; is('an old bill is refused', !(await check(A, old, 75)).ok); await shop.clean(); is('old bills are cleaned, paid ones stay', !await store.get('order:' + old) && !!await store.get('order:' + order));
	await pay(A, old, 'late'); is('a payment without a bill is returned', last('refundStarPayment').telegram_payment_charge_id === 'late');
	is('the bot never sees who gets the gift', !JSON.stringify([...store.m]).includes('chat_type'));
	document.body.innerHTML = '<pre></pre>'; document.querySelector('pre').textContent = lines.join('\n') + `\n${lines.length - bad} of ${lines.length}`;
})().catch(e => { document.body.innerHTML = '<pre></pre>'; document.querySelector('pre').textContent = 'CRASH ' + e.stack; });
