/*
 * 대화형 카드 UI :: 결과 페이지 (Figma 68:3979)
 * 보장 구성·금액·보험료 계산 규칙은 spec/card-result.json 에서 읽는다. 값은 모두 가상 예시다.
 * 설계 페이지가 sessionStorage 'advisorCardState' 에 저장한 선택값을 읽고, 없으면 Figma 기본 상태(30대·큰 병+치료·전기납)로 연다.
 * 계산 교체 지점: calcGroupPremium() 한 곳. 실제 요율표/API가 생기면 이 함수만 바꾼다.
 */
(function () {
    'use strict';

    var CFG = window.ADVISOR_CARD_CONFIG || {};
    var KEY = 'advisorCardState';
    var R = null, SC = null;
    var root = document.getElementById('acRoot');
    var sheet = document.getElementById('acSheet');
    var dim = document.getElementById('acDim');
    var V = null;   // 화면 상태

    function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
    function won(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
    function amt(n) {
        if (n >= 100000000 && n % 100000000 === 0) return won(n / 100000000) + '억원';
        if (n % 10000 === 0) return won(n / 10000) + '만원';
        return won(n) + '원';
    }
    function roundAmt(v) { return v >= 100000 ? Math.round(v / 10000) * 10000 : Math.round(v / 1000) * 1000; }
    function byId(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }
    function toast(msg) {
        var t = document.getElementById('acToast'); if (!t) return;
        t.textContent = msg; t.classList.add('is-on');
        clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('is-on'); }, 2200);
    }
    function avatarSvg() {
        var face = '<svg viewBox="0 0 35 28" aria-hidden="true"><ellipse cx="17.5" cy="14" rx="14" ry="12" fill="#fff"/><circle cx="12.5" cy="12.5" r="1.8" fill="#2b6635"/><circle cx="22.5" cy="12.5" r="1.8" fill="#2b6635"/><path d="M12 18c1.6 2 3.4 3 5.5 3s3.9-1 5.5-3" stroke="#2b6635" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>';
        if (!CFG.avatarUrl) return '<div class="ac-avatar">' + face + '</div>';
        return '<div class="ac-avatar"><img class="ac-avatar__img" alt="" src="' + esc(CFG.avatarUrl) + '" onerror="this.parentNode.innerHTML=this.getAttribute(\'data-fb\')" data-fb="' + esc(face) + '"></div>';
    }

    /* ---------- 상태 ---------- */
    function loadFlowState() {
        var s = null;
        try { s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { s = null; }
        return s || { age: 'a30_39', concerns: ['big', 'treat'], budget: 'b10_15', pay: 'full', term: 't80', fromDefault: true };
    }
    function initState() {
        var f = loadFlowState();
        var ageChoice = byId(SC.age.choices, f.age) || SC.age.choices[1];
        V = {
            flow: f,
            ageBand: ageChoice.id,
            years: ageChoice.default_age,
            gender: R.defaults.gender,
            term: byId(R.conditions.terms, f.term) ? f.term : R.conditions.terms[0].id,
            pay: byId(R.conditions.pays, f.pay) ? f.pay : R.conditions.pays[0].id,
            death: R.base_contract.death.default,
            waiver: !!R.waiver.default_on,
            active: {}, level: {}
        };
        if (f.birth && f.gender) { V.years = f.years; V.gender = f.gender; }
        var ids = f.concerns && f.concerns.length ? f.concerns : ['unknown'];
        R.group_order.forEach(function (g) { V.active[g] = false; });
        ids.forEach(function (c) { (R.concern_groups[c] || []).forEach(function (g) { V.active[g] = true; }); });
        applyBudget(f);
        // 결과 페이지에서 '추가'를 눌러 담은 보장도 되살려 쓸 수 있도록 지금은 저장하지 않는다(새로고침 시 초기화).
    }
    // 선택 예산을 월 보험료 상한으로 보고, 우선순위(group_order) 뒤쪽 보장부터 제외한다.
    function applyBudget(f) {
        var cap = (R.budget_caps || {})[f.budget] || {};
        V.cap = cap.max == null ? null : cap.max;
        V.budgetLabel = cap.label || '';
        V.excluded = []; V.overFirst = false;
        if (V.cap == null) return;
        var T = totals();
        var act = R.group_order.filter(function (g) { return V.active[g]; });
        while (T.total > V.cap && act.length > 1) {
            var last = act.pop();
            V.active[last] = false; V.excluded.unshift(last);
            T = totals();
        }
        V.overFirst = T.total > V.cap;
    }
    function josa(word, a, b) {
        var c = word.charCodeAt(word.length - 1) - 0xAC00;
        if (c < 0 || c > 11171) return b;
        return c % 28 ? a : b;
    }
    function changed() {
        return V.death !== R.base_contract.death.default || V.waiver || R.group_order.some(function (g) { return V.active[g] && V.level[g] != null && V.level[g] !== R.adjust.default; });
    }

    /* ---------- 계산 (가상) ---------- */
    function levelMult(g) { var A = R.adjust; var i = V.level[g] != null ? V.level[g] : A.default; return A.steps[i]; }
    function scaleOf(g) {
        var s = (R.premium.scale_by_budget[V.flow.budget] || 1) * (R.premium.scale_by_age[V.ageBand] || 1);
        (V.flow.concerns || []).forEach(function (c) {
            var m = R.concern_groups.amount_scale[c];
            if (m && m[g]) s *= m[g];
        });
        return s * levelMult(g);
    }
    function calcGroupPremium(gid) {
        var g = R.groups[gid];
        var p = R.premium;
        var ageF = Math.exp(p.age_exp * (V.years - p.ref_age));
        var genF = g.gender_factor[V.gender] || 1;
        var payF = byId(R.conditions.pays, V.pay).factor;
        var termF = byId(R.conditions.terms, V.term).factor;
        return Math.round(g.ref_premium * ageF * genF * payF * termF * scaleOf(gid));
    }
    function totals() {
        var sub = 0, per = {};
        R.group_order.forEach(function (g) { if (V.active[g]) { per[g] = calcGroupPremium(g); sub += per[g]; } });
        var death = Math.round((V.death - R.base_contract.death.default) / 10000 * R.base_contract.death.per_man_won);
        var waiver = V.waiver ? Math.round(sub * R.premium.waiver_rate) : 0;
        if (!sub) return { per: per, sub: 0, total: 0 };   // 담은 보장이 없으면 기본계약·면제특약도 계산하지 않는다
        return { per: per, sub: sub, total: sub + death + waiver };
    }

    /* ---------- 렌더 ---------- */
    function summaryHtml(T) {
        var B = R.summary.budget_text;
        var lines = [B.lead];
        var left = (V.excluded || []).filter(function (g) { return !V.active[g]; });
        if (left.length) {
            var nm = left.map(function (g) { return '‘' + R.groups[g].name + '’'; }).join(', ');
            lines.push(B.lack.replace('{names}', '<span class="ac-hl">' + esc(nm) + '</span>').replace('{은는}', josa(nm.replace(/[‘’]/g, ''), '은', '는')));
            lines.push(B.lack_rec);
        } else if (!(V.excluded || []).length) {
            lines.push(V.flow.budget === 'bnone' ? B.ok_none : (V.cap == null ? B.ok_open : B.ok));
        }
        if (V.overFirst) {
            var first = R.group_order.filter(function (g) { return V.active[g]; })[0];
            if (first) lines.push(B.over_first.replace('{first}', '<span class="ac-hl">‘' + esc(R.groups[first].name) + '’</span>'));
        }
        var txt = lines.map(function (l, i) { return '<p' + (i === 0 ? '' : ' class="ac-sumcard__more"') + '>' + (l.indexOf('<span') >= 0 ? l.replace(/^(.*?)(<span)/, function (m, a, b) { return esc(a) + b; }) : esc(l)) + '</p>'; }).join('');
        var cmp = '';
        if (V.cap != null && T.total) {
            var diff = T.total - V.cap;
            cmp = '<p class="ac-sumcard__budget">' + esc(B.compare.replace('{budget}', V.budgetLabel).replace('{total}', won(T.total))) + ' · <b class="' + (diff > 0 ? 'is-over' : 'is-in') + '">' + esc(diff > 0 ? B.compare_over.replace('{diff}', won(diff)) : B.compare_in) + '</b></p>';
        }
        return '<section class="ac-res-sum">'
            + '<div class="ac-res-sum__top">' + avatarSvg() + '<div class="ac-res-sum__bubble">' + esc(R.summary.bubble) + '</div></div>'
            + '<div class="ac-sumcard"><p class="ac-sumcard__prod">' + esc(R.summary.product) + '</p>'
            + '<div class="ac-sumcard__txt">' + txt + '</div>' + cmp
            + '<p class="ac-sumcard__hint">' + esc(R.summary.hint) + '</p></div>'
            + '<button type="button" class="ac-link" data-act="detail" style="text-align:left">' + esc(R.summary.detail_link) + '</button>'
            + '</section>';
    }
    function condRow(label, value, act) {
        return '<div class="ac-cond__row"><p class="ac-cond__k">' + esc(label) + '</p><div class="ac-cond__v"><b>' + esc(value) + '</b><span class="ac-cond__bar">|</span><button type="button" class="ac-edit" data-act="' + act + '">수정</button></div></div>';
    }
    function itemValue(it, s) {
        if (it.amount_text && s === 1) return it.amount_text;
        var u = it.unit ? '/' + it.unit : '';
        if (it.amount_min) return amt(roundAmt(it.amount_min * s)) + '~' + amt(roundAmt(it.amount * s)) + u;
        return amt(roundAmt(it.amount * s)) + u;
    }
    function itemsHtml(gid) {
        var s = scaleOf(gid);
        return R.groups[gid].items.map(function (it) {
            return '<div class="ac-item"><p class="ac-item__k">' + esc(it.name) + '</p><p class="ac-item__v">' + esc(itemValue(it, s)) + '</p></div>';
        }).join('');
    }
    // 보장 담기/빼기 토글 스위치. 켜짐 = 결과에 담김, 꺼짐 = 빠짐(제외된 보장도 같은 스위치로 다시 담는다)
    function groupToggle(gid, g, on) {
        return '<button type="button" class="ac-toggle" role="switch" aria-checked="' + on + '" aria-label="' + esc(g.name + (on ? ' 담김' : ' 빠짐')) + '" data-act="toggle-group" data-g="' + gid + '"></button>';
    }
    function groupHtml(gid, T) {
        var g = R.groups[gid];
        if (!V.active[gid]) {
            return '<div class="ac-grp"><div class="ac-grp__head"><p class="ac-grp__name">' + esc(g.name) + '</p><div class="ac-grp__right">' + groupToggle(gid, g, false) + '</div></div></div>';
        }
        var s = scaleOf(gid);
        var items = itemsHtml(gid);
        return '<div class="ac-grp"><div class="ac-grp__head"><p class="ac-grp__name">' + esc(g.name) + '</p><div class="ac-grp__right"><button type="button" class="ac-grp__act" data-act="edit-group" data-g="' + gid + '">수정</button><span class="ac-grp__vbar"></span>' + groupToggle(gid, g, true) + '</div></div>'
            + '<div class="ac-grp__line"></div><div class="ac-grp__items">' + items + '</div>'
            + '<div class="ac-grp__line"></div><div class="ac-grp__total"><p>월 보험료</p><b>월 ' + won(T.per[gid]) + '원</b></div></div>';
    }
    function render() {
        var y = window.pageYOffset;
        var T = totals();
        var t = byId(R.conditions.terms, V.term), pay = byId(R.conditions.pays, V.pay);
        var any = R.group_order.some(function (g) { return V.active[g]; });
        var html = summaryHtml(T);
        html += '<main class="ac-res"><section class="ac-sec"><p class="ac-sec__title">' + esc(R.conditions.title) + '</p><p class="ac-sec__hint">' + esc(R.conditions.hint) + '</p>'
            + '<div class="ac-cond">'
            + condRow('나이 · 성별', V.years + '세 · ' + (V.gender === 'M' ? '남성' : '여성'), 'edit-person')
            + condRow('보험기간', t.label, 'edit-term')
            + condRow('납입기간', pay.label, 'edit-pay')
            + '</div>';
        R.group_order.forEach(function (g) { html += groupHtml(g, T); });
        html += '<div class="ac-base"><p class="ac-base__t">' + esc(R.base_contract.title) + '</p><div class="ac-sep"></div>'
            + '<div class="ac-cond__row"><p class="ac-cond__k">' + esc(R.base_contract.death.label) + '</p><div class="ac-cond__v"><b>' + amt(V.death) + '</b><span class="ac-cond__bar">|</span><button type="button" class="ac-edit" data-act="edit-death">수정</button></div></div></div>';
        html += '<div class="ac-waiver"><div class="ac-waiver__head"><div class="ac-waiver__k"><span>' + esc(R.waiver.label) + '</span>'
            + '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="#293a46" stroke-width="1.2"/><path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.3-.8.6-.8 1.2" fill="none" stroke="#293a46" stroke-width="1.2" stroke-linecap="round"/><circle cx="8" cy="11.6" r=".8" fill="#293a46"/></svg></div>'
            + '<button type="button" class="ac-toggle" role="switch" aria-checked="' + V.waiver + '" aria-label="' + esc(R.waiver.label) + '" data-act="waiver"></button></div>'
            + '<p class="ac-waiver__desc">' + esc(R.waiver.desc) + '</p></div>';
        html += '</section><section class="ac-docs"><p class="ac-docs__t">' + esc(R.docs.title) + '</p>'
            + R.docs.links.map(function (d) { return '<button type="button" class="ac-doc" data-act="doc" data-d="' + d.id + '"><span class="ac-doc__k">' + esc(d.label) + '</span><span class="ac-doc__a">' + esc(d.action) + '</span></button>'; }).join('')
            + '</section></main>';
        html += '<div class="ac-bar"><div class="ac-bar__sum"><p class="ac-bar__k">' + esc(R.bottom.label) + '</p><div class="ac-bar__v"><strong>월 ' + won(T.total) + '원</strong><small>'
            + esc(!any ? R.bottom.empty_notice : (changed() ? R.bottom.note_changed : R.bottom.note_default)) + '</small></div></div>'
            + '<button type="button" class="ac-cta" data-act="join"' + (any ? '' : ' disabled') + '>' + esc(R.bottom.cta) + '</button>'
            + (R.bottom.dummy_notice ? '<p class="ac-bar__dummy">' + esc(R.bottom.dummy_notice) + '</p>' : '') + '</div>';
        root.innerHTML = html;
        window.scrollTo(0, y);
    }

    /* ---------- 바텀시트 ---------- */
    function openSheet(html) { sheet.innerHTML = html; dim.classList.add('is-on'); sheet.classList.add('is-on'); }
    function closeSheet() { dim.classList.remove('is-on'); sheet.classList.remove('is-on'); sheet.innerHTML = ''; sheet.__cancel = null; }
    function optionSheet(title, opts, current, onSel) {
        openSheet('<h2>' + esc(title) + '</h2><div class="ac-sheet__opts">' + opts.map(function (o) {
            return '<button type="button" class="ac-sheet__opt' + (o.id === current ? ' is-sel' : '') + '" data-id="' + esc(o.id) + '"><span>' + esc(o.label) + '</span></button>';
        }).join('') + '</div><div class="ac-sheet__btns"><button type="button" class="ac-cta ac-cta--ghost" data-close>닫기</button></div>');
        sheet.querySelectorAll('.ac-sheet__opt').forEach(function (b) {
            b.addEventListener('click', function () { onSel(b.getAttribute('data-id')); closeSheet(); render(); });
        });
        sheet.querySelector('[data-close]').addEventListener('click', closeSheet);
    }
    // 보장 수정: 현재 보장 내용을 보여 주고 ▲▼ 로 보장 금액 단계를 올리고 내린다. 적용 전에는 취소로 되돌린다.
    function levelLabel(g) { var m = levelMult(g); return m === 1 ? '기본 보장' : '기본의 ' + m + '배'; }
    function groupSheet(gid) {
        var A = R.adjust, g = R.groups[gid];
        var before = V.level[gid] != null ? V.level[gid] : A.default;
        function draw() {
            var i = V.level[gid] != null ? V.level[gid] : A.default;
            openSheet('<h2>' + esc(g.name + A.title_suffix) + '</h2><p class="ac-sheet__hint">' + esc(A.hint) + '</p>'
                + '<div class="ac-adj"><button type="button" class="ac-adj__b" data-dir="-1" aria-label="' + esc(A.down) + '"' + (i <= 0 ? ' disabled' : '') + '>−</button>'
                + '<div class="ac-adj__v"><span class="ac-adj__k">' + esc(A.level_label) + '</span><b>' + esc(levelLabel(gid)) + '</b></div>'
                + '<button type="button" class="ac-adj__b" data-dir="1" aria-label="' + esc(A.up) + '"' + (i >= A.steps.length - 1 ? ' disabled' : '') + '>+</button></div>'
                + '<div class="ac-grp__items ac-sheet__items">' + itemsHtml(gid) + '</div>'
                + '<div class="ac-adj__price"><span>월 보험료</span><b>월 ' + won(calcGroupPremium(gid)) + '원</b></div>'
                + '<div class="ac-sheet__btns"><button type="button" class="ac-cta ac-cta--ghost" data-cancel>' + esc(A.cancel) + '</button><button type="button" class="ac-cta" data-apply>' + esc(A.apply) + '</button></div>');
            sheet.querySelectorAll('.ac-adj__b').forEach(function (b) {
                b.addEventListener('click', function () { V.level[gid] = i + (+b.getAttribute('data-dir')); draw(); });
            });
            sheet.querySelector('[data-apply]').addEventListener('click', function () { closeSheet(); render(); });
            sheet.querySelector('[data-cancel]').addEventListener('click', function () { V.level[gid] = before; closeSheet(); });
        }
        sheet.__cancel = function () { V.level[gid] = before; };
        draw();
    }
    function ageFromBirth(s) {
        if (!/^\d{8}$/.test(s)) return { err: '생년월일 8자리를 입력해 주세요. 예) 19880315' };
        var y = +s.slice(0, 4), m = +s.slice(4, 6), d = +s.slice(6, 8);
        var dt = new Date(y, m - 1, d);
        if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return { err: '존재하지 않는 날짜예요.' };
        var now = new Date();
        if (dt > now) return { err: '미래 날짜는 입력할 수 없어요.' };
        var age = now.getFullYear() - y - ((now.getMonth() < m - 1 || (now.getMonth() === m - 1 && now.getDate() < d)) ? 1 : 0);
        var lim = R.defaults.age_limit;
        if (age < lim.min || age > lim.max) return { err: '가입 가능 연령은 만 ' + lim.min + '세~' + lim.max + '세예요. (임시 기준)' };
        return { age: age };
    }
    function personSheet() {
        var g = V.gender;
        openSheet('<h2>나이 · 성별 수정</h2>'
            + '<div class="ac-sheet__field"><label for="acBirth">생년월일 (8자리)</label><input id="acBirth" inputmode="numeric" maxlength="8" placeholder="19880315" autocomplete="off"></div>'
            + '<div class="ac-sheet__field"><label>성별</label><div class="ac-seg"><button type="button" data-g="M">남성</button><button type="button" data-g="F">여성</button></div></div>'
            + '<p class="ac-sheet__err" id="acErr"></p>'
            + '<div class="ac-sheet__btns"><button type="button" class="ac-cta ac-cta--ghost" data-close>닫기</button><button type="button" class="ac-cta" id="acOk">확인</button></div>');
        var seg = sheet.querySelectorAll('.ac-seg button');
        function mark() { seg.forEach(function (b) { b.classList.toggle('is-sel', b.getAttribute('data-g') === g); }); }
        mark();
        seg.forEach(function (b) { b.addEventListener('click', function () { g = b.getAttribute('data-g'); mark(); }); });
        sheet.querySelector('[data-close]').addEventListener('click', closeSheet);
        sheet.querySelector('#acOk').addEventListener('click', function () {
            var r = ageFromBirth(sheet.querySelector('#acBirth').value.replace(/\D/g, ''));
            if (r.err) { sheet.querySelector('#acErr').textContent = r.err; return; }
            V.years = r.age; V.gender = g; closeSheet(); render();
        });
    }
    function detailSheet() {
        var D = R.detail_sheet;
        openSheet('<h2>' + esc(D.title) + '</h2><ul class="ac-sheet__list">' + D.key_limits.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>'
            + '<p class="ac-sheet__list" style="padding-left:0">' + esc(D.product_note) + '</p>'
            + '<div class="ac-sheet__btns"><button type="button" class="ac-cta" data-close>확인</button></div>');
        sheet.querySelector('[data-close]').addEventListener('click', closeSheet);
    }

    /* ---------- 이벤트 ---------- */
    root.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]'); if (!b) return;
        var act = b.getAttribute('data-act'), g = b.getAttribute('data-g');
        if (act === 'toggle-group') {
            if (V.active[g]) { V.active[g] = false; delete V.level[g]; } else V.active[g] = true;
            render();
            var nb = root.querySelector('[data-act="toggle-group"][data-g="' + g + '"]');
            if (nb && nb.focus) nb.focus({ preventScroll: true });
        }
        else if (act === 'edit-group') groupSheet(g);
        else if (act === 'waiver') { V.waiver = !V.waiver; render(); }
        else if (act === 'edit-person') personSheet();
        else if (act === 'edit-term') optionSheet('보험기간 수정', R.conditions.terms, V.term, function (id) { V.term = id; });
        else if (act === 'edit-pay') optionSheet('납입기간 수정', R.conditions.pays, V.pay, function (id) { V.pay = id; });
        else if (act === 'edit-death') optionSheet('사망보험금 수정', R.base_contract.death.options.map(function (n) { return { id: String(n), label: amt(n) }; }), String(V.death), function (id) { V.death = +id; });
        else if (act === 'detail') detailSheet();
        else if (act === 'doc') {
            var d = byId(R.docs.links, b.getAttribute('data-d'));
            if (d && d.url) window.open(d.url, '_blank'); else toast('자료 URL이 아직 정해지지 않았어요. (프로토타입)');
        }
        else if (act === 'join') {
            if (CFG.joinUrl) location.href = CFG.joinUrl; else toast('가입 화면 URL이 아직 정해지지 않았어요. (프로토타입)');
        }
    });
    dim.addEventListener('click', function () { if (sheet.__cancel) sheet.__cancel(); closeSheet(); });

    function init() {
        Promise.all([fetch(CFG.resultUrl).then(function (r) { return r.json(); }), fetch(CFG.scenarioUrl).then(function (r) { return r.json(); })])
            .then(function (a) { R = a[0]; SC = a[1]; initState(); render(); })
            .catch(function (e) { root.innerHTML = '<p style="padding:16px;color:#d93025">결과 데이터를 불러오지 못했어요.</p>'; if (window.console) console.error(e); });
    }
    init();
})();
