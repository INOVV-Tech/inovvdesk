(function () {
    'use strict';
    const panel = document.querySelector('[data-work-card-browser]');
    if (!panel) return;
    const expand = panel.querySelector('[data-work-expand]');
    const searchBar = panel.querySelector('[data-work-search]');
    const search = searchBar.querySelector('input');
    const list = panel.querySelector('.work-my-cards-list');
    const status = panel.querySelector('[data-work-card-status]');
    const pager = panel.querySelector('[data-work-pagination]');
    const previous = pager.querySelector('[data-work-prev]');
    const next = pager.querySelector('[data-work-next]');
    const initialLabel = expand.textContent;
    let page = 1;
    let revision = 0;
    let timer;

    function renderCard(card) {
        const link = document.createElement('a');
        link.className = 'work-my-cards-item';
        link.href = card.url;
        if (Number(card.workspace_enabled)) link.dataset.openWorkCard = card.id;
        const main = document.createElement('span');
        main.className = 'work-my-cards-main';
        const title = document.createElement('strong');
        title.textContent = card.title;
        const context = document.createElement('span');
        context.textContent = [card.board_name, card.front_name].filter(Boolean).join(' · ');
        main.append(title, context);
        link.append(main);
        if (card.due_display) {
            const due = document.createElement('span');
            due.className = 'work-my-cards-due' + (card.is_overdue ? ' is-overdue' : '');
            due.textContent = card.due_display;
            link.append(due);
        }
        return link;
    }

    async function load(target, focusCard) {
        clearTimeout(timer);
        const request = ++revision;
        const url = new URL(panel.dataset.api, location.href);
        url.searchParams.set('page_number', target);
        url.searchParams.set('q', search.value);
        list.setAttribute('aria-busy', 'true');
        previous.disabled = next.disabled = true;
        try {
            const response = await fetch(url, { cache: 'no-store' });
            if (!response.ok) throw new Error();
            const data = await response.json();
            if (request !== revision) return;
            if (target > 1 && !data.items.length) return load(Math.max(1, Math.ceil(data.total / 5)), focusCard);
            page = target;
            panel.querySelector('[data-work-open-count]').textContent = data.all_open;
            panel.querySelector('[data-work-overdue-count]').textContent = data.all_overdue;
            panel.querySelector('.work-my-cards-meta').hidden = !data.all_open;
            panel.querySelector('.work-my-cards-overdue').hidden = !data.all_overdue;
            panel.querySelector('[data-work-count-separator]').hidden = !data.all_overdue;
            list.replaceChildren(...data.items.map(renderCard));
            status.textContent = data.total ? '' : panel.dataset.empty;
            previous.disabled = target <= 1;
            next.disabled = !data.next_page;
            pager.hidden = searchBar.hidden || (previous.disabled && next.disabled);
            if (focusCard) {
                const source = list.querySelector('[data-open-work-card="' + Number(focusCard) + '"]');
                (source || (searchBar.hidden ? expand : search)).focus();
            }
        } catch (error) {
            if (request !== revision) return;
            list.replaceChildren();
            pager.hidden = true;
            status.textContent = panel.dataset.error;
        } finally {
            if (request === revision) list.removeAttribute('aria-busy');
        }
    }

    expand.addEventListener('click', function () {
        searchBar.hidden = !searchBar.hidden;
        expand.setAttribute('aria-expanded', String(!searchBar.hidden));
        expand.textContent = searchBar.hidden ? initialLabel : expand.dataset.collapse;
        if (searchBar.hidden) search.value = '';
        else search.focus();
        load(1);
    });
    search.addEventListener('input', function () {
        ++revision;
        clearTimeout(timer);
        timer = setTimeout(() => load(1), 150);
    });
    panel.querySelector('[data-work-clear]').addEventListener('click', function () {
        search.value = '';
        search.focus();
        load(1);
    });
    previous.addEventListener('click', () => load(page - 1));
    next.addEventListener('click', () => load(page + 1));
    panel.addEventListener('work-card-changed', event => load(page, event.detail));
})();
