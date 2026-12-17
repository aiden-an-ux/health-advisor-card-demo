/*
 * 대화형 카드 UI :: 설계 페이지 (Figma 65:3452)
 * 대화 내용·선택지·분기 문구는 모두 spec/card-scenario.json 에서 읽는다. 이 파일에는 문구를 넣지 않는다.
 * 흐름: 히어로 → (CTA) → 연령대 → 가장 걱정되는 상황 → 추가 걱정(반복, '아니요'로 종료) → 월 보험료 예산 → 납입·보장 기간 → 요약 → 결과 페이지
 * 결과 페이지로 넘기는 값은 sessionStorage 'advisorCardState' 에 저장한다.
 */
(function () {
    'use strict';

    var CFG = window.ADVISOR_CARD_CONFIG || {};
    var KEY = 'advisorCardState';
    var S = null;                       // 시나리오 JSON
    var chat = document.getElementById('acChat');
    var history = [];                   // [{step, id}]
    var segs = [];                      // [{block, card, answer}] : 질문 카드 하나당 한 칸
    var summaryBlock = null;
    var started = false;

    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
    function parts(arr) {
        return arr.map(function (p) { return p.hl ? '<span class="ac-hl">' + esc(p.t) + '</span>' : esc(p.t); }).join('');
    }
    function oneLine(s) { return String(s).replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim(); }
    function toast(msg) {
        var t = document.getElementById('acToast'); if (!t) return;
        t.textContent = msg; t.classList.add('is-on');
        clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('is-on'); }, 2200);
    }
    function scrollToNode(node) {
        var y = node.getBoundingClientRect().top + window.pageYOffset - 60;
        window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    }
    // 상담사 아바타: 얼굴 이미지(CFG.avatarUrl). 이미지가 없으면 임시 도형으로 대체
    var FALLBACK_FACE = '<svg viewBox="0 0 35 28" aria-hidden="true"><ellipse cx="17.5" cy="14" rx="14" ry="12" fill="#fff"/><circle cx="12.5" cy="12.5" r="1.8" fill="#2b6635"/><circle cx="22.5" cy="12.5" r="1.8" fill="#2b6635"/><path d="M12 18c1.6 2 3.4 3 5.5 3s3.9-1 5.5-3" stroke="#2b6635" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>';
    function avatar() {
        var a = el('div', 'ac-avatar');
        if (CFG.avatarUrl) {
            var img = new Image();
            img.alt = ''; img.className = 'ac-avatar__img'; img.src = CFG.avatarUrl;
            img.onerror = function () { a.innerHTML = FALLBACK_FACE; };
            a.appendChild(img);
        } else a.innerHTML = FALLBACK_FACE;
        return a;
    }

    /* ---------- 데이터 조회 ---------- */
    function ageChoice(id) { return S.age.choices.filter(function (c) { return c.id === id; })[0]; }
    function concernChoice(id) { return S.concern.choices.filter(function (c) { return c.id === id; })[0]; }
    function pick(step) { var h = history.filter(function (x) { return x.step === step; }); return h.length ? h[h.length - 1].id : null; }
    function concernIds() {
        return history.filter(function (h) { return h.step === 'concern' && h.id !== S.concern.none.id; }).map(function (h) { return h.id; });
    }

    /* ---------- 질문 카드 / 답변 ---------- */
    function questionCard(spec, idx) {
        var card = el('div', 'ac-card');
        card.appendChild(el('p', 'ac-q', parts(spec.question)));
        if (spec.hint) card.appendChild(el('p', 'ac-hint', esc(spec.hint)));
        card.appendChild(el('div', 'ac-sep'));
        var opts = el('div', 'ac-opts' + (spec.grid ? ' ac-opts--grid' : ''));
        spec.choices.forEach(function (c) {
            var b = el('button', 'ac-opt', esc(c.label));
            b.type = 'button';
            b.addEventListener('click', function () { onPick(idx, spec.step, c); });
            opts.appendChild(b);
        });
        card.appendChild(opts);
        return card;
    }
    function makeBlock(responses, card, firstBlock) {
        var b = el('div', 'ac-block' + (firstBlock ? ' ac-block--pad' : ''));
        b.appendChild(avatar());
        (responses || []).forEach(function (r) { if (r) b.appendChild(el('div', 'ac-bubble', esc(r))); });
        if (card) b.appendChild(card);
        chat.appendChild(b);
        return b;
    }
    function answerEl(label, idx) {
        var a = el('div', 'ac-answer');
        a.appendChild(el('div', 'ac-answer__bubble', esc(oneLine(label))));
        var e = el('button', 'ac-answer__edit', '수정 &gt;');
        e.type = 'button';
        e.addEventListener('click', function () { redo(idx); });
        a.appendChild(e);
        return a;
    }

    /* ---------- 단계별 카드 스펙 ---------- */
    function spec(step, remaining) {
        if (step === 'age') return { step: 'age', question: S.age.question, grid: true, choices: S.age.choices };
        if (step === 'concern-primary') return { step: 'concern', question: S.concern.primary_question, hint: S.concern.primary_hint, choices: S.concern.choices };
        if (step === 'concern-more') return { step: 'concern', question: S.concern.more_question, choices: [S.concern.none].concat(remaining) };
        if (step === 'budget') return { step: 'budget', question: S.budget.question, choices: S.budget.choices };
        return { step: 'pay', question: S.pay.question, choices: S.pay.choices };
    }

    /* ---------- 다음 단계 결정 (분기 규칙) ---------- */
    function choiceOf(sec, id) { return sec.choices.filter(function (c) { return c.id === id; })[0] || {}; }
    function plan() {
        var last = history[history.length - 1];
        if (!last) return { responses: [S.intro.lines.join('\n')], card: spec('age'), first: true };
        if (last.step === 'age') {
            return { responses: [ageChoice(last.id).response], card: spec('concern-primary') };
        }
        if (last.step === 'concern') {
            if (last.id === S.concern.none.id) return { responses: [S.messages.concern_done], card: spec('budget') };
            var c = concernChoice(last.id);
            var isPrimary = history.filter(function (h) { return h.step === 'concern'; }).length === 1;
            if (isPrimary && c.primary_only) return { responses: [c.response], card: spec('budget') };
            var resp = isPrimary ? c.response : (c.response_more || c.response);
            var chosen = concernIds();
            var remaining = S.concern.choices.filter(function (x) { return !x.primary_only && chosen.indexOf(x.id) < 0; });
            if (!remaining.length) return { responses: [resp, S.messages.concern_done], card: spec('budget') };
            return { responses: [resp], card: spec('concern-more', remaining) };
        }
        if (last.step === 'budget') return { responses: [choiceOf(S.budget, last.id).response], card: spec('pay') };
        return { summary: true, responses: [choiceOf(S.pay, last.id).response] };
    }

    /* 로딩(입력 중) 말풍선: 단계가 바뀌기 전 typing_ms(기본 1초) 동안 보여 준다 (Figma 80:4726) */
    var typingEl = null, typingTimer = null;
    function cancelTyping() {
        if (typingTimer) { clearTimeout(typingTimer); typingTimer = null; }
        if (typingEl) { typingEl.remove(); typingEl = null; }
    }
    function withTyping(fn) {
        cancelTyping();
        var b = el('div', 'ac-block ac-typing-block');
        b.appendChild(avatar());
        b.appendChild(el('div', 'ac-typing', '<i class="ac-typing__dot2"></i><i class="ac-typing__dot1"></i><span class="ac-typing__d"></span><span class="ac-typing__d"></span><span class="ac-typing__d"></span>'));
        b.setAttribute('role', 'status'); b.setAttribute('aria-label', '입력 중');
        chat.appendChild(b); typingEl = b;
        scrollToNode(b);
        var ms = (S.messages && S.messages.typing_ms != null) ? S.messages.typing_ms : 1000;
        typingTimer = setTimeout(function () { cancelTyping(); fn(); }, ms);
    }
    function advance(noDelay) {
        if (noDelay === true) return doAdvance(true);
        withTyping(function () { doAdvance(false); });
    }
    function doAdvance(noScroll) {
        var p = plan();
        if (p.summary) return showSummary(p.responses);
        var idx = segs.length;
        var card = questionCard(p.card, idx);
        var block = makeBlock(p.responses, card, p.first);
        segs.push({ block: block, card: card, answer: null });
        if (!noScroll) scrollToNode(block);
    }

    function onPick(idx, step, choice) {
        if (history.length !== idx) return;                 // 이미 지난 질문
        history.push({ step: step, id: choice.id });
        segs[idx].card.classList.add('is-done');
        var a = answerEl(choice.label, idx);
        segs[idx].block.insertAdjacentElement('afterend', a);
        segs[idx].answer = a;
        advance();
    }

    // '수정 >' : 해당 질문 이후를 지우고 그 질문을 다시 고른다
    function redo(idx) {
        for (var i = segs.length - 1; i > idx; i--) {
            segs[i].block.remove();
            if (segs[i].answer) segs[i].answer.remove();
        }
        segs.length = idx + 1;
        if (segs[idx].answer) { segs[idx].answer.remove(); segs[idx].answer = null; }
        cancelTyping();
        if (summaryBlock) { summaryBlock.remove(); summaryBlock = null; }
        if (birthBlock) { birthBlock.remove(); birthBlock = null; person = {}; }
        history.length = idx;
        segs[idx].card.classList.remove('is-done');
        scrollToNode(segs[idx].block);
    }

    /* ---------- 요약 ---------- */
    function summaryRows() {
        var ids = concernIds();
        var concerns = S.concern.choices.filter(function (c) { return ids.indexOf(c.id) > -1; }).map(function (c) { return c.summary; });
        var budget = S.budget.choices.filter(function (c) { return c.id === pick('budget'); })[0];
        var pay = S.pay.choices.filter(function (c) { return c.id === pick('pay'); })[0];
        return [
            [S.summary.rows[0], [ageChoice(pick('age')).summary]],
            [S.summary.rows[1], concerns],
            [S.summary.rows[2], [budget.summary]],
            [S.summary.rows[3], [pay.summary]]
        ];
    }
    function saveState() {
        var ids = concernIds();
        var order = S.concern.choices.map(function (c) { return c.id; });
        var pay = S.pay.choices.filter(function (c) { return c.id === pick('pay'); })[0];
        var state = {
            age: pick('age'),
            concerns: order.filter(function (id) { return ids.indexOf(id) > -1; }),
            birth: person.birth, gender: person.gender, years: person.years, budget: pick('budget'), pay: pay.pay, term: pay.term, payChoice: pay.id, ts: Date.now()
        };
        try { sessionStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* 저장 불가 시 결과 페이지가 기본값으로 열린다 */ }
    }
    var person = {}, birthBlock = null;
    function ageOf(s) {
        if (!/^\d{8}$/.test(s)) return { err: '생년월일 8자리를 입력해 주세요. 예) 19900101' };
        var y = +s.slice(0, 4), m = +s.slice(4, 6), d = +s.slice(6, 8), dt = new Date(y, m - 1, d), now = new Date();
        if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return { err: '존재하지 않는 날짜예요.' };
        if (dt > now) return { err: '미래 날짜는 입력할 수 없어요.' };
        var age = now.getFullYear() - y - ((now.getMonth() < m - 1 || (now.getMonth() === m - 1 && now.getDate() < d)) ? 1 : 0);
        var lim = (S.person && S.person.age_limit) || { min: 19, max: 70 };
        if (age < lim.min || age > lim.max) return { err: '가입 가능 연령은 만 ' + lim.min + '세~' + lim.max + '세예요. (임시 기준)' };
        return { age: age };
    }
    // 요약 → '보험료 결과 보기' → 생년월일·성별 입력 말풍선 → 입력완료 → 결과 페이지
    function showPerson(trigger) {
        if (birthBlock || typingEl) return;
        trigger.disabled = true;
        withTyping(function () { buildPerson(); });
    }
    function buildPerson() {
        var P = S.person;
        var block = el('div', 'ac-block');
        block.appendChild(avatar());
        var card = el('div', 'ac-bubble ac-person');
        card.appendChild(el('p', 'ac-q', P.question.map(function (p) { return p.hl ? '<span class="ac-acc2">' + esc(p.t) + '</span>' : esc(p.t); }).join('')));
        card.appendChild(el('div', 'ac-sep'));
        var inp = el('input', 'ac-input');
        inp.type = 'text'; inp.inputMode = 'numeric'; inp.maxLength = 8; inp.placeholder = P.placeholder; inp.autocomplete = 'off';
        inp.addEventListener('input', function () { inp.value = inp.value.replace(/\D/g, ''); err.textContent = ''; });
        card.appendChild(inp);
        var seg = el('div', 'ac-gender');
        P.genders.forEach(function (g) {
            var b = el('button', 'ac-opt', esc(g.label));
            b.type = 'button'; b.dataset.g = g.id;
            b.addEventListener('click', function () {
                person.gender = g.id; err.textContent = '';
                [].forEach.call(seg.children, function (x) { x.classList.toggle('is-on', x === b); });
            });
            seg.appendChild(b);
        });
        card.appendChild(seg);
        var err = el('p', 'ac-err', '');
        err.setAttribute('role', 'alert');
        card.appendChild(err);
        var ok = el('button', 'ac-pill', esc(P.submit));
        ok.type = 'button';
        ok.addEventListener('click', function () {
            var r = ageOf(inp.value);
            if (r.err) { err.textContent = r.err; inp.focus(); return; }
            if (!person.gender) { err.textContent = P.gender_required; return; }
            person.birth = inp.value; person.years = r.age;
            saveState(); location.href = CFG.resultUrl;
        });
        card.appendChild(ok);
        block.appendChild(card);
        chat.appendChild(block);
        birthBlock = block;
        scrollToNode(block);
        inp.focus({ preventScroll: true });
    }
    function showSummary(responses) {
        var block = el('div', 'ac-block');
        block.appendChild(avatar());
        (responses || []).forEach(function (r) { if (r) block.appendChild(el('div', 'ac-bubble', esc(r))); });
        block.appendChild(el('div', 'ac-bubble ac-bubble--mint', esc(S.messages.summary_intro)));
        var card = el('div', 'ac-card ac-sum');
        card.appendChild(el('p', 'ac-q', esc(S.summary.title)));
        card.appendChild(el('p', 'ac-hint', esc(S.summary.sub)));
        var rows = el('div', 'ac-sum__rows');
        summaryRows().forEach(function (r) {
            var row = el('div', 'ac-row');
            row.appendChild(el('p', 'ac-row__k', esc(r[0])));
            row.appendChild(el('div', 'ac-row__v', r[1].map(function (v) { return '<span>' + esc(v) + '</span>'; }).join('')));
            rows.appendChild(row);
        });
        card.appendChild(rows);
        card.appendChild(el('div', 'ac-sep'));
        var btn = el('button', 'ac-opt', esc(S.summary.cta));
        btn.type = 'button';
        btn.addEventListener('click', function () { showPerson(btn); });
        card.appendChild(btn);
        block.appendChild(card);
        chat.appendChild(block);
        summaryBlock = block;
        scrollToNode(block);
    }

    /* ---------- 히어로 ---------- */
    function renderHero() {
        var h = S.hero;
        var hero = el('section', 'ac-hero');
        var body = el('div', 'ac-hero__body');
        body.appendChild(el('p', 'ac-hero__product', esc(h.product)));
        body.appendChild(el('h2', 'ac-hero__title', h.title.map(function (p) { return p.hl ? '<span class="ac-acc">' + esc(p.t) + '</span>' : esc(p.t); }).join('')));
        var chips = el('div', 'ac-hero__chips');
        h.chips.forEach(function (c) { chips.appendChild(el('span', 'ac-chip', esc(c))); });
        body.appendChild(chips);
        var ul = el('ul', 'ac-hero__notes');
        h.notes.forEach(function (n) { ul.appendChild(el('li', '', esc(n))); });
        body.appendChild(ul);
        hero.appendChild(body);
        if (CFG.heroImageUrl) {
            var ch = new Image();
            ch.alt = ''; ch.className = 'ac-hero__char'; ch.src = CFG.heroImageUrl;
            ch.onerror = function () { ch.remove(); };
            hero.appendChild(ch);
        }
        var cta = el('button', 'ac-hero__cta', esc(h.cta));
        cta.type = 'button';
        cta.addEventListener('click', function () {
            if (h.cta_action === 'popup' && S.feature_popup) { openFeature(cta); return; }
            var f = chat.querySelector('.ac-block');
            if (f) scrollToNode(f);
        });
        hero.appendChild(cta);
        chat.appendChild(hero);
    }

    // ===== 상품 특장점 하단 팝업 (히어로 CTA) =====
    var FEAT_ICONS = {
        shield: '<path d="M12 3l7 3v5c0 4.6-3 8.1-7 10-4-1.9-7-5.4-7-10V6z"/><path d="M8.8 12.2l2.2 2.2 4.2-4.4"/>',
        coin: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M9.6 9.6c0-1 1.1-1.6 2.4-1.6s2.4.6 2.4 1.6-1.1 1.4-2.4 1.6-2.4.6-2.4 1.7 1.1 1.7 2.4 1.7 2.4-.7 2.4-1.7"/>',
        percent: '<path d="M7 17L17 7"/><circle cx="8" cy="8" r="2"/><circle cx="16" cy="16" r="2"/>',
        waiver: '<rect x="3.5" y="6.5" width="17" height="12" rx="3"/><path d="M3.5 10.5h17M7.5 15h3"/>'
    };
    function featIcon(k) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (FEAT_ICONS[k] || FEAT_ICONS.shield) + '</svg>'; }
    var feat = null;                    // {dim, sheet, opener}
    function closeFeature() {
        if (!feat) return;
        var f = feat; feat = null;
        document.removeEventListener('keydown', f.onKey);
        f.dim.classList.remove('is-on'); f.sheet.classList.remove('is-on');
        document.body.classList.remove('ac-lock');
        setTimeout(function () { f.dim.remove(); f.sheet.remove(); }, 260);
        if (f.opener) f.opener.focus();
    }
    function openFeature(opener) {
        if (feat) return;
        var P = S.feature_popup;
        var dim = el('div', 'ac-dim ac-dim--feat');
        var sheet = el('div', 'ac-sheet ac-sheet--feature');
        sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'acFeatTitle');
        sheet.innerHTML =
            '<button type="button" class="ac-feat__close" aria-label="' + esc(P.close_label || '닫기') + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
            '<div class="ac-feat__scroll"><h2 class="ac-feat__title" id="acFeatTitle">' + parts(P.title) + '</h2>' +
            (P.sub ? '<p class="ac-feat__sub">' + esc(P.sub) + '</p>' : '') +
            '<ul class="ac-feat__list">' + P.items.map(function (it) {
                return '<li class="ac-feat__item"><span class="ac-feat__icon">' + featIcon(it.icon) + '</span><div class="ac-feat__txt"><h3>' + parts(it.title) + '</h3>' +
                    (it.desc ? '<p>' + esc(it.desc) + '</p>' : '') + '</div></li>';
            }).join('') + '</ul>' +
            (P.notes && P.notes.length ? '<ul class="ac-feat__notes">' + P.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
        document.body.appendChild(dim); document.body.appendChild(sheet);
        document.body.classList.add('ac-lock');
        var onKey = function (e) { if (e.key === 'Escape') closeFeature(); };
        document.addEventListener('keydown', onKey);
        feat = { dim: dim, sheet: sheet, opener: opener, onKey: onKey };
        dim.addEventListener('click', closeFeature);
        sheet.querySelector('.ac-feat__close').addEventListener('click', closeFeature);
        requestAnimationFrame(function () { requestAnimationFrame(function () {
            dim.classList.add('is-on'); sheet.classList.add('is-on');
            sheet.querySelector('.ac-feat__close').focus();
        }); });
    }

    function init() {
        var logo = document.getElementById('acLogo');
        if (logo && CFG.logoUrl) logo.src = CFG.logoUrl;
        fetch(CFG.scenarioUrl).then(function (r) { return r.json(); }).then(function (j) {
            S = j; renderHero(); started = true; advance(true);
        }).catch(function (e) {
            chat.innerHTML = '<p style="color:#d93025">시나리오를 불러오지 못했어요. ' + esc(CFG.scenarioUrl) + '</p>';
            if (window.console) console.error(e);
        });
    }
    init();
})();
