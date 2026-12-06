/**
 * Project card detail modal — Phase 2.
 *
 * Opens from the card open affordance (data-project-action="card-open-detail"),
 * loads the card detail view model through the project-card-detail endpoint
 * and renders internal comments, checklists and attachments. Rich description
 * editing uses Quill (same CDN as ticket detail) with editor-image uploads.
 * All writes go through the project API endpoints with X-CSRF-Token.
 */
(function () {
    'use strict';

    var modal = document.getElementById('project-card-detail-modal');
    if (!modal) return;

    var cfg = window.appConfig || {};
    var API = cfg.apiUrl || ('index.php?page=api');
    var currentCardId = 0;
    var currentCard = null;
    var createListId = 0;
    var commentEditor = null;
    var editCommentId = 0;
    var opener = null;
    var loadSequence = 0;
    var organization = modal.querySelector('[data-card-organization]');
    var timeSection = modal.querySelector('[data-project-time]');
    var timeForm = timeSection.querySelector('form');
    var timeOpener = null;
    var operationId = null;
    var timeModel = null;
    var completion = modal.querySelector('[data-project-completion]');
    var completeButton = modal.querySelector('[data-complete-task]');
    var pendingMove = null;
    var completeWithTime = false;
    var changedWorkCard = false;
    var assigneeSelect = modal.querySelector('[data-project-card-assignee-select]');
    var initialAssignees = assigneeSelect.innerHTML;

    function esc(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function nl2br(value) {
        return esc(value).replace(/\n/g, '<br>');
    }

    function toast(message, type) {
        if (window.showAppToast) window.showAppToast(message, type || 'success');
    }

    function api(action, payload) {
        return fetch(API + '&action=' + action, {
            method: 'POST',
            headers: {
                'X-CSRF-Token': window.csrfToken || '',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload || {})
        }).then(function (r) { return r.json(); });
    }

    function readCardDetail(id) {
        var url = new URL(API, location.href);
        url.searchParams.set('action', 'project-card-detail');
        url.searchParams.set('id', id);
        return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); });
    }

    function uploadFile(cardId, file) {
        var formData = new FormData();
        formData.append('card_id', cardId);
        formData.append('file', file);
        return fetch(API + '&action=upload', {
            method: 'POST',
            headers: { 'X-CSRF-Token': window.csrfToken || '' },
            body: formData
        }).then(function (r) { return r.json(); });
    }

    function confirmAction(message) {
        if (window.confirm && !message) return true;
        return window.confirm(message);
    }

    // --- Modal open/close ---

    function openCardDetail(cardId, opts) {
        opts = opts || {};
        if (organization) organization.hidden = true;
        pendingMove = opts.move || null;
        completeWithTime = false;
        completion.hidden = true;
        completeButton.hidden = true;
        modal.querySelector('[data-project-history]').hidden = true;
        opener = opts.opener || document.activeElement;
        changedWorkCard = false;
        var sequence = ++loadSequence;
        timeSection.hidden = true;
        timeForm.hidden = true;
        timeForm.removeAttribute('aria-busy');
        timeSection.querySelector('[data-time-status]').textContent = '';
        modal.classList.remove('project-card-pending');
        modal.querySelector('[data-project-card-blockers]').hidden = true;
        assigneeSelect.innerHTML = initialAssignees;
        editCommentId = 0;
        currentCardId = parseInt(cardId, 10) || 0;
        createListId = currentCardId > 0 ? 0 : (parseInt(opts.listId, 10) || 0);
        currentCard = null;
        setCreateModeUI(currentCardId <= 0);

        var composer = modal.querySelector('.project-comment-input');
        if (composer) composer.value = '';

        if (!currentCardId) {
            modal.classList.remove('hidden');
            renderDetailMeta();
            syncTitleInput();
            syncAssigneeSelect();
            syncDueInput();
            var preview = modal.querySelector('[data-project-card-detail-description]');
            if (preview) preview.innerHTML = '';
            resetDescriptionEditor({});
            setDescriptionEditor(true);
            return;
        }

        var cardEl = document.querySelector('.project-card[data-project-card-id="' + currentCardId + '"]');
        if (cardEl) {
            try {
                currentCard = JSON.parse(cardEl.getAttribute('data-project-card-json')) || {};
            } catch (e) {
                currentCard = {};
            }
        }

        modal.classList.remove('hidden');
        modal.classList.add('project-card-pending');
        var heading = modal.querySelector('[data-project-card-detail-title]');
        heading.textContent = modal.dataset.loading;
        modal.querySelector('button[data-project-action="card-detail-close"]').focus();
        readCardDetail(currentCardId).then(function (data) {
            if (sequence !== loadSequence) return;
            if (!data || data.error) throw new Error(data && data.error || modal.dataset.loadError);
            if (currentCardId !== parseInt(data.card && data.card.id, 10)) return;
            currentCard = data.card || currentCard;
            renderDetail(data);
            if (opts.move) showDecision();
            modal.classList.remove('project-card-pending');
            heading.textContent = (cfg.cardDetailLabel || 'Card details') + ': ' + currentCard.title;
        }).catch(function (error) {
            if (sequence === loadSequence) heading.textContent = error.message || modal.dataset.loadError;
        });
    }

    function closeCardDetail() {
        ++loadSequence;
        modal.classList.add('hidden');
        setDescriptionEditor(false);
        if (opener && opener.isConnected) opener.focus();
        if (changedWorkCard && opener) {
            opener.dispatchEvent(new CustomEvent('work-card-changed', { bubbles: true, detail: currentCardId }));
            changedWorkCard = false;
        }
    }

    function setCreateModeUI(create) {
        var deleteBtn = modal.querySelector('[data-project-action="card-detail-delete"]');
        if (deleteBtn) deleteBtn.classList.toggle('hidden', create);
        var archiveBtn = modal.querySelector('.project-card-detail-archive');
        if (archiveBtn) {
            archiveBtn.classList.toggle('hidden', create);
            if (!create) archiveBtn.setAttribute('data-project-card-id', String(currentCardId || ''));
        }
        modal.querySelectorAll('.project-card-detail-comments, .project-card-detail-checklists, .project-card-detail-attachments')
            .forEach(function (section) { section.classList.toggle('hidden', create); });
        var head = modal.querySelector('[data-project-card-detail-title]');
        if (head && create) head.textContent = cfg.newCardLabel || 'New card';
    }

    function currentBoardId() {
        var el = document.querySelector('[data-project-board-id]');
        return el ? parseInt(el.getAttribute('data-project-board-id'), 10) || 0 : 0;
    }

    function titleValue() {
        var input = modal.querySelector('[data-project-card-title-input]');
        return input ? input.value.trim() : '';
    }

    function assigneeValue() {
        var sel = modal.querySelector('[data-project-card-assignee-select]');
        return sel ? sel.value || '' : '';
    }

    function dueValueDb() {
        var input = modal.querySelector('[data-project-card-due-input]');
        var value = input ? input.value : '';
        if (value) {
            value = value.replace('T', ' ');
            if (value.length === 16) value += ':00';
        }
        return value;
    }

    // --- Static meta recap (title, assignee, priority, due date) ---

    function renderDetailMeta() {
        var meta = modal.querySelector('[data-project-card-detail-meta]');
        if (!meta) return;
        var card = currentCard || {};
        var parts = [];
        if (card.workspace_enabled) {
            parts.push('<span>' + esc(card.board_name) + '</span>');
            if (card.front_name) parts.push('<span>' + esc(card.front_name) + '</span>');
        }
        if (card.priority_label) {
            parts.push('<span class="project-priority-inline project-priority-inline--' + esc(card.priority || 'medium') + '">' + esc(card.priority_label) + '</span>');
        }
        meta.innerHTML = parts.join('');
    }

    // --- Detail rendering ---

    function renderDetail(detail) {
        renderDetailMeta();
        renderTime(detail.time);
        if (organization) {
            organization.hidden = !detail.actions.can_execute || Number(currentCard.is_archived) === 1;
            organization.open = false;
            organization.querySelectorAll('form').forEach(function (form) {
                form.reset();
                form.elements.card_id.value = currentCardId;
            });
            organization.querySelector('[name="front_id"]').value = currentCard.front_id || 0;
            organization.querySelector('[name="delivery_id"]').value = currentCard.delivery_id || 0;
        }
        completeButton.dataset.destination = detail.final_list_id || 0;
        completeButton.hidden = !detail.actions.can_execute || !detail.final_list_id || Number(detail.final_list_id) === Number(currentCard.list_id);
        var history = modal.querySelector('[data-project-history]');
        history.hidden = !detail.history || !detail.history.length;
        history.querySelector('ul').innerHTML = (detail.history || []).map(function (item) {
            var fields = [history.dataset[item.kind], item.author, item.created_at, item.reason];
            if (item.kind === 'time_deleted') fields.push('#' + item.entry_id, item.minutes + ' min');
            return '<li>' + fields.filter(Boolean).map(esc).join(' · ') + '</li>';
        }).join('');
        var history = modal.querySelector('[data-project-card-blockers]');
        var blockers = detail.blockers || [];
        history.hidden = blockers.length === 0;
        history.querySelector('[data-project-blocker-history]').innerHTML = blockers.map(function (row) {
            var started = '<time datetime="' + esc(row.started_at.replace(' ', 'T')) + '">' + esc(formatDate(row.started_at)) + '</time>';
            var resolved = row.resolved_at ? ' · ' + esc(modal.dataset.resolved) + ' ' + esc(row.resolved_by_name)
                + ' · <time data-project-resolved-at datetime="' + esc(row.resolved_at.replace(' ', 'T')) + '">' + esc(formatDate(row.resolved_at)) + '</time>' : '';
            return '<p>' + esc(modal.dataset.waiting) + ' · ' + esc(row.reason) + ' · ' + esc(row.next_actor)
                + ' · ' + esc(modal.dataset.started) + ' ' + started + resolved + '</p>';
        }).join('');
        if (detail.card.workspace_enabled && detail.assignee_options) {
            assigneeSelect.length = 1;
            detail.assignee_options.forEach(function (agent) { assigneeSelect.add(new Option(agent.name, agent.id)); });
        }
        renderDescription(detail.card, detail.description_html);
        renderComments(detail.comments || []);
        renderChecklists(detail.checklists || []);
        renderAttachments(detail.attachments || []);
        var readOnly = detail.actions && detail.actions.can_execute === false;
        modal.querySelectorAll('input, select, textarea').forEach(function (field) { field.disabled = readOnly; });
        modal.querySelectorAll('button[data-project-action]').forEach(function (button) {
            var action = button.getAttribute('data-project-action');
            if (action !== 'card-detail-close' && action !== 'card-detail-cancel') button.hidden = readOnly;
        });
        modal.querySelectorAll('.project-comment-composer, .project-checklist-composer, .project-checklist-item-composer, .project-attachment-composer')
            .forEach(function (composer) { composer.hidden = readOnly; });
        syncTitleInput();
        syncAssigneeSelect();
        syncDueInput();
    }

    function renderTime(model) {
        timeModel = model;
        timeSection.hidden = !model;
        if (!model) return;
        timeSection.querySelector('[data-time-total]').textContent = model.total_minutes;
        timeSection.querySelector('[data-time-entries]').innerHTML = model.entries.map(function (entry) {
            return '<li>' + esc(entry.worked_date) + ' · ' + esc(entry.author) + ' · ' + esc(entry.duration_minutes) + ' min</li>';
        }).join('');
        timeSection.querySelector('[data-time-actions]').hidden = !model.can_write || !timeForm.hidden;
    }

    function showDecision() {
        completeWithTime = false;
        completeButton.hidden = true;
        completion.hidden = false;
        completion.querySelector('form').hidden = true;
        completion.querySelector('form').reset();
        completion.querySelector('[role=alert]').textContent = '';
        var log = completion.querySelector('[data-completion-time]');
        log.hidden = !timeModel || !timeModel.can_write;
        timeSection.hidden = true;
        (log.hidden ? completion.querySelector('[data-completion-reason]') : log).focus();
    }
    function movementSaved() {
        if (document.querySelector('[data-project-board]')) {
            location.reload();
        } else {
            changedWorkCard = true;
            closeCardDetail();
        }
    }
    document.addEventListener('project-completion-required', function (event) {
        openCardDetail(event.detail.move.card_id, event.detail);
    });
    async function confirmMovement(move) {
        var sequence = loadSequence;
        try {
            var result = await api('project-card-move',move);
            if (sequence !== loadSequence) return;
            if (result.completion_required) { showDecision(); return; }
            if (!result.success) throw new Error(result.error || timeSection.dataset.saveError);
            movementSaved();
        } catch (error) {
            if (sequence === loadSequence) {
                completion.hidden = false;
                completion.querySelector('[role=alert]').textContent = error.message || timeSection.dataset.saveError;
            }
        }
    }
    completeButton.addEventListener('click',function () {
        pendingMove = {card_id:currentCardId,to_list_id:Number(completeButton.dataset.destination),order:[]};
        confirmMovement(pendingMove);
    });
    completion.querySelector('[data-completion-back]').addEventListener('click', closeCardDetail);
    completion.querySelector('[data-completion-reason]').addEventListener('click', function () {
        var form = completion.querySelector('form');
        form.hidden = false;
        form.elements.justification.focus();
    });
    completion.querySelector('form').addEventListener('submit',async function (event) {
        event.preventDefault();
        var button = this.querySelector('button');
        button.disabled = true;
        try { await confirmMovement(Object.assign({}, pendingMove, {justification:this.elements.justification.value})); }
        finally { button.disabled = false; }
    });
    completion.querySelector('[data-completion-time]').addEventListener('click',function () {
        completeWithTime = true;
        completion.hidden = true;
        timeSection.hidden = false;
        timeSection.querySelector('[data-work-operation=time]').click();
    });

    function updateTicketChoice() {
        var choice = timeForm.elements.ticket_mode.value;
        timeForm.querySelector('[data-time-description]').hidden = choice !== 'create';
        timeForm.querySelector('[data-time-existing]').hidden = choice !== 'existing';
    }

    function closeTimeForm() {
        timeForm.hidden = true;
        timeSection.querySelector('[data-time-actions]').hidden = false;
        if (timeOpener) timeOpener.focus();
    }

    timeSection.addEventListener('click', function (event) {
        if (event.target.closest('[data-time-back]')) {
            closeTimeForm();
            if (completeWithTime) showDecision();
            return;
        }
        var button = event.target.closest('[data-work-operation]');
        if (!button || !timeModel || !timeModel.can_write) return;
        timeOpener = button;
        operationId = null;
        timeForm.reset();
        timeForm.querySelector('button[type=submit]').disabled = false;
        timeForm.querySelector('[data-time-back]').disabled = false;
        timeForm.querySelector('[role=alert]').textContent = '';
        timeSection.querySelector('[data-time-status]').textContent = '';
        var logging = button.dataset.workOperation === 'time';
        var current = timeForm.querySelector('option[value=current]');
        if (!current.dataset.label) current.dataset.label = current.textContent;
        current.textContent = current.dataset.label + (timeModel.ticket_id ? ' #' + timeModel.ticket_id : '');
        current.hidden = !logging || !timeModel.ticket_id;
        current.disabled = current.hidden;
        timeForm.elements.ticket_mode.value = current.hidden ? 'create' : 'current';
        timeForm.elements.description.value = timeModel.description;
        var now = new Date();
        timeForm.elements.worked_date.value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0,10);
        timeForm.querySelectorAll('[data-time-duration]').forEach(function (label) { label.hidden = !logging; });
        timeForm.querySelector('[data-time-preview]').textContent = [timeModel.company,currentCard.board_name,
            currentCard.front_name || timeSection.dataset.noFront,currentCard.title].join(' · ');
        updateTicketChoice();
        timeSection.querySelector('[data-time-actions]').hidden = true;
        timeForm.hidden = false;
        timeForm.elements.ticket_mode.focus();
    });
    timeForm.elements.ticket_mode.addEventListener('change', updateTicketChoice);
    timeForm.addEventListener('input', function () { operationId = null; });
    timeForm.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (timeForm.getAttribute('aria-busy') === 'true') return;
        var action = timeOpener.dataset.workOperation;
        var fields = timeForm.elements;
        var error = timeForm.querySelector('[role=alert]');
        error.textContent = '';
        if (action === 'time' && (!Number.isInteger(Number(fields.minutes.value)) || Number(fields.minutes.value) < 1)) {
            error.textContent = timeSection.dataset.invalidMinutes;
            fields.minutes.focus();
            return;
        }
        if (!operationId) operationId = Array.from(crypto.getRandomValues(new Uint8Array(16)), function (n) {
            return n.toString(16).padStart(2,'0');
        }).join('');
        var payload = {card_id:currentCardId, operation_id:operationId, ticket_mode:fields.ticket_mode.value};
        if (payload.ticket_mode === 'create') payload.description = fields.description.value;
        if (payload.ticket_mode === 'existing') payload.ticket_id = fields.ticket_id.value;
        if (action === 'time') {
            payload.worked_date = fields.worked_date.value;
            payload.minutes = fields.minutes.value;
        }
        var sequence = loadSequence;
        var status = timeSection.querySelector('[data-time-status]');
        Array.from(fields).forEach(function (field) { field.disabled = true; });
        timeForm.setAttribute('aria-busy','true');
        status.textContent = timeSection.dataset.saving;
        try {
            var result = completeWithTime ? await api('project-card-move',Object.assign({},pendingMove,{time:payload}))
                : await api('project-card-' + action, payload);
            if (sequence !== loadSequence) return;
            if (!result.success) throw new Error(result.error || timeSection.dataset.saveError);
            if (completeWithTime) { movementSaved(); return; }
            var model = await readCardDetail(currentCardId);
            if (sequence !== loadSequence) return;
            if (!model.time) throw new Error(model.error || timeSection.dataset.saveError);
            closeTimeForm();
            renderTime(model.time);
            status.textContent = timeSection.dataset.saved;
        } catch (failure) {
            if (sequence === loadSequence) {
                error.textContent = failure.message || timeSection.dataset.saveError;
                status.textContent = '';
            }
        } finally {
            if (sequence === loadSequence) {
                Array.from(fields).forEach(function (field) { field.disabled = false; });
                timeForm.removeAttribute('aria-busy');
            }
        }
    });

    function syncTitleInput() {
        var input = modal.querySelector('[data-project-card-title-input]');
        if (!input) return;
        var title = currentCard && currentCard.title ? currentCard.title : '';
        if (input.value !== title) input.value = title;
    }

    function syncAssigneeSelect() {
        var sel = modal.querySelector('[data-project-card-assignee-select]');
        if (!sel) return;
        var assigneeId = currentCard && currentCard.assignee_id ? String(currentCard.assignee_id) : '';
        if (sel.value !== assigneeId) sel.value = assigneeId;
    }

    function toDatetimeLocal(value) {
        if (!value) return '';
        var match = String(value).match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?)?/);
        if (!match) return '';
        return match[1] + 'T' + (match[2] || '00:00');
    }

    function syncDueInput() {
        var input = modal.querySelector('[data-project-card-due-input]');
        if (!input) return;
        var due = toDatetimeLocal(currentCard && currentCard.due_date);
        if (input.value !== due) {
            if (input._flatpickr) input._flatpickr.setDate(due, false);
            else input.value = due;
        }
    }

    function sanitizeDescriptionHtml(html) {
        html = String(html == null ? '' : html);
        if (html.indexOf('<') === -1) return nl2br(html);
        return html
            .replace(/<\s*(script|style|iframe|object|embed|form|input|button|video|audio|link|meta)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
            .replace(/<\s*(script|style|iframe|object|embed|form|input|button|video|audio|link|meta)[^>]*\/?>/gi, '')
            .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
            .replace(/\s(href|src|style)\s*=\s*(['"])\s*javascript:[^'"]*\2/gi, '')
            .replace(/\sstyle\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    }

    function renderDescription(card, descriptionHtml) {
        var preview = modal.querySelector('[data-project-card-detail-description]');
        if (!preview) return;
        var html = (card && card.description) ? (descriptionHtml != null ? descriptionHtml : card.description) : '';
        preview.innerHTML = sanitizeDescriptionHtml(html);
        resetDescriptionEditor(card || {});
    }

    function formatDate(value) {
        if (!value) return '';
        var date = new Date(String(value).replace(' ', 'T'));
        if (isNaN(date.getTime())) return esc(value);
        return date.toLocaleString();
    }

    function formatSize(bytes) {
        if (!bytes) return '';
        var units = ['B', 'KB', 'MB', 'GB'];
        var i = 0;
        var size = Number(bytes) || 0;
        while (size >= 1024 && i < units.length - 1) {
            size /= 1024;
            i++;
        }
        return size.toFixed(i === 0 ? 0 : 1) + ' ' + units[i];
    }

    function renderComments(comments) {
        var section = modal.querySelector('.project-card-detail-comments');
        var list = section ? section.querySelector('[data-project-comments-list]') : null;
        if (!list) return;
        list.innerHTML = comments.map(function (comment) {
            var author = esc(comment.first_name || comment.last_name ? ((comment.first_name || '') + ' ' + (comment.last_name || '')).trim() : (comment.author_email || 'Unknown'));
            return '<div class="project-comment" data-project-comment-id="' + esc(comment.id) + '">' +
                '<div class="project-comment-meta"><strong>' + author + '</strong>' +
                '<span class="project-comment-date">' + formatDate(comment.created_at) + '</span>' +
                '<span class="project-comment-actions">' +
                '<button type="button" class="project-icon-action" title="' + esc(cfg.editCommentTitle || 'Edit') + '" data-project-action="card-comment-edit" data-project-comment-id="' + esc(comment.id) + '">' + editIcon() + '</button>' +
                '<button type="button" class="project-icon-action project-icon-action--danger" title="' + esc(cfg.deleteCommentTitle || 'Delete') + '" data-project-action="card-comment-delete" data-project-comment-id="' + esc(comment.id) + '">' + trashIcon() + '</button>' +
                '</span></div>' +
                '<div class="project-comment-body">' + nl2br(comment.body || '') + '</div>' +
                '</div>';
        }).join('') || '<p class="project-comments-empty">' + esc(cfg.noCommentsLabel || 'No comments yet') + '</p>';
    }

    function renderChecklists(checklists) {
        var section = modal.querySelector('.project-card-detail-checklists');
        var list = section ? section.querySelector('[data-project-checklists-list]') : null;
        if (!list) return;
        list.innerHTML = checklists.map(function (checklist) {
            var progress = checklist.progress || { done: 0, total: 0 };
            var pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
            var items = (checklist.items || []).map(function (item) {
                return '<li class="project-checklist-item' + (item.is_checked ? ' is-checked' : '') + '">' +
                    '<label class="project-checklist-item-label">' +
                    '<input type="checkbox" class="project-checklist-checkbox" data-project-action="card-checklist-item-toggle" data-project-item-id="' + esc(item.id) + '"' + (item.is_checked ? ' checked' : '') + '>' +
                    '<span class="project-checklist-item-name">' + esc(item.name || '') + '</span>' +
                    '</label>' +
                    '<button type="button" class="project-icon-action project-icon-action--danger" title="' + esc(cfg.deleteItemTitle || 'Delete') + '" data-project-action="card-checklist-item-delete" data-project-item-id="' + esc(item.id) + '">' + trashIcon() + '</button>' +
                    '</li>';
            }).join('');
            return '<div class="project-checklist" data-project-checklist-id="' + esc(checklist.id) + '">' +
                '<div class="project-checklist-head">' +
                '<strong class="project-checklist-name">' + esc(checklist.name || '') + '</strong>' +
                '<span class="project-checklist-progress">' + progress.done + '/' + progress.total + '</span>' +
                '<span class="project-checklist-bar"><span class="project-checklist-bar-fill" style="width:' + pct + '%"></span></span>' +
                '<button type="button" class="project-icon-action project-icon-action--danger" title="' + esc(cfg.deleteChecklistTitle || 'Delete') + '" data-project-action="card-checklist-delete" data-project-checklist-id="' + esc(checklist.id) + '">' + trashIcon() + '</button>' +
                '</div>' +
                '<ul class="project-checklist-items">' + items + '</ul>' +
                '<div class="project-checklist-item-composer">' +
                '<input type="text" class="form-input w-full project-checklist-item-input" placeholder="' + esc(cfg.itemNamePlaceholder || 'Item...') + '" aria-label="' + esc(cfg.itemNameLabel || 'Item name') + '">' +
                '<button type="button" class="fd-button fd-button--secondary fd-button--sm" data-project-action="card-checklist-item-save" data-project-checklist-id="' + esc(checklist.id) + '">' + esc(cfg.addItemLabel || 'Add item') + '</button>' +
                '</div>' +
                '</div>';
        }).join('') || '<p class="project-checklists-empty">' + esc(cfg.noChecklistsLabel || 'No checklists yet') + '</p>';
    }

    function renderAttachments(attachments) {
        var section = modal.querySelector('.project-card-detail-attachments');
        var list = section ? section.querySelector('[data-project-attachments-list]') : null;
        if (!list) return;
        list.innerHTML = attachments.map(function (attachment) {
            var url = attachment.download_url || ('attachment.php?f=' + encodeURIComponent(attachment.filename || ''));
            return '<div class="project-attachment" data-project-attachment-id="' + esc(attachment.id) + '">' +
                '<a class="project-attachment-link" href="' + esc(url) + '" target="_blank" rel="noopener">' +
                paperclipIcon() + '<span class="project-attachment-name">' + esc(attachment.original_name || attachment.filename || '') + '</span>' +
                '<span class="project-attachment-size">' + formatSize(attachment.file_size) + '</span>' +
                '</a>' +
                '<button type="button" class="project-icon-action project-icon-action--danger" title="' + esc(cfg.deleteAttachmentTitle || 'Delete') + '" data-project-action="card-attachment-delete" data-project-attachment-id="' + esc(attachment.id) + '">' + trashIcon() + '</button>' +
                '</div>';
        }).join('') || '<p class="project-attachments-empty">' + esc(cfg.noAttachmentsLabel || 'No attachments yet') + '</p>';
    }

    // --- Rich description (Quill) ---

    function ensureQuill() {
        if (commentEditor || typeof Quill === 'undefined') return;
        commentEditor = new Quill('#project-card-description-editor', {
            theme: 'snow',
            placeholder: '',
            modules: {
                toolbar: [['bold', 'italic', 'underline', 'strike'], [{ 'list': 'ordered' }, { 'list': 'bullet' }], ['link', 'image']]
            }
        });
        if (window.initQuillImageUpload) {
            window.initQuillImageUpload(commentEditor, {
                uploadUrl: API + '&action=upload',
                csrfToken: window.csrfToken || '',
                getCardId: document.querySelector('[data-project-workspace-tabs], [data-work-card-browser]') ? function () { return currentCardId; } : null,
                saveCardFirst: modal.dataset.saveCardFirst
            });
        }
    }

    function resetDescriptionEditor(card) {
        ensureQuill();
        if (!commentEditor) return;
        commentEditor.root.innerHTML = card.description || '';
        setDescriptionEditor(false);
    }

    function setDescriptionEditor(enabled) {
        var wrap = modal.querySelector('[data-project-card-description-editor-wrap]');
        var editBtn = modal.querySelector('[data-project-action="card-description-edit"]');
        var saveBtn = modal.querySelector('[data-project-action="card-description-save"]');
        if (wrap) wrap.classList.toggle('hidden', !enabled);
        if (enabled) {
            ensureQuill();
        }
        if (editBtn) editBtn.classList.toggle('hidden', enabled);
        if (saveBtn) saveBtn.classList.toggle('hidden', !enabled);
    }

    // --- Comment editing prefilled through the composer ---

    function beginCommentEdit(commentId) {
        var row = modal.querySelector('.project-comment[data-project-comment-id="' + commentId + '"]');
        if (!row) return;
        editCommentId = parseInt(commentId, 10) || 0;
        var textarea = modal.querySelector('.project-comment-input');
        if (textarea) {
            textarea.value = row.querySelector('.project-comment-body').textContent.trim();
            textarea.focus();
        }
    }

    // --- Actions ---

    function saveComment() {
        var textarea = modal.querySelector('.project-comment-input');
        if (!textarea) return;
        var body = textarea.value.trim();
        if (!body) {
            toast(cfg.commentRequiredLabel || 'Comment body is required.', 'error');
            return;
        }
        var payload = editCommentId > 0 ? { id: editCommentId, body: body } : { card_id: currentCardId, body: body };
        api('project-card-comment-save', payload).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            editCommentId = 0;
            textarea.value = '';
            toast(cfg.commentAddedLabel || 'Comment added.');
            refreshDetail();
        });
    }

    function deleteComment(commentId) {
        if (!confirmAction(cfg.deleteCommentConfirm || 'Delete this comment?')) return;
        api('project-card-comment-delete', { id: commentId }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            toast(cfg.commentDeletedLabel || 'Comment deleted.');
            refreshDetail();
        });
    }

    function saveChecklist() {
        var input = modal.querySelector('.project-checklist-input');
        if (!input) return;
        var name = input.value.trim();
        if (!name) {
            toast(cfg.checklistNameRequiredLabel || 'Checklist name is required.', 'error');
            return;
        }
        api('project-card-checklist-save', { card_id: currentCardId, name: name }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            input.value = '';
            toast(cfg.checklistAddedLabel || 'Checklist added.');
            refreshDetail();
        });
    }

    function deleteChecklist(checklistId) {
        if (!confirmAction(cfg.deleteChecklistConfirm || 'Delete this checklist and its items?')) return;
        api('project-card-checklist-delete', { id: checklistId }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            refreshDetail();
        });
    }

    function saveChecklistItem(checklistId) {
        var block = modal.querySelector('.project-checklist[data-project-checklist-id="' + checklistId + '"]');
        if (!block) return;
        var input = block.querySelector('.project-checklist-item-input');
        if (!input) return;
        var name = input.value.trim();
        if (!name) {
            toast(cfg.itemNameRequiredLabel || 'Item name is required.', 'error');
            return;
        }
        api('project-card-checklist-item-save', { checklist_id: checklistId, name: name }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            refreshDetail();
        });
    }

    function toggleChecklistItem(itemId, checked) {
        api('project-card-checklist-item-toggle', { id: itemId, is_checked: checked ? 1 : 0 }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
            }
            refreshDetail();
        });
    }

    function deleteChecklistItem(itemId) {
        if (!confirmAction(cfg.deleteItemConfirm || 'Delete this item?')) return;
        api('project-card-checklist-item-delete', { id: itemId }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            refreshDetail();
        });
    }

    function saveDescription() {
        ensureQuill();
        if (!commentEditor) return;
        var description = commentEditor.root.innerHTML;
        if (currentCardId <= 0) {
            createCard(description);
            return;
        }
        var card = currentCard || {};
        api('project-card-save', {
            id: currentCardId,
            title: titleValue() || card.title || '',
            description: description,
            assignee_id: card.assignee_id || 0,
            due_date: card.due_date || '',
            priority: card.priority || 'medium'
        }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            var cardEl = document.querySelector('.project-card[data-project-card-id="' + currentCardId + '"]');
            if (cardEl) {
                currentCard.description = description;
                cardEl.setAttribute('data-project-card-json', JSON.stringify(currentCard));
                var preview = cardEl.querySelector('.project-card-description');
                if (preview) {
                    preview.innerHTML = sanitizeDescriptionHtml(description);
                }
            }
            refreshDetail();
        });
    }

    function createCard(description) {
        var title = titleValue();
        if (!title) {
            toast(cfg.titleRequiredLabel || 'Title is required.', 'error');
            return;
        }
        if (!createListId) {
            toast(cfg.listRequiredLabel || 'List is required.', 'error');
            return;
        }
        api('project-card-save', {
            board_id: currentBoardId(),
            list_id: createListId,
            title: title,
            description: description,
            assignee_id: assigneeValue() ? (parseInt(assigneeValue(), 10) || 0) : 0,
            due_date: dueValueDb(),
            priority: 'medium'
        }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            toast(cfg.cardCreatedLabel || 'Card created.');
            location.reload();
        });
    }

    function saveTitle() {
        var card = currentCard || {};
        var title = titleValue();
        if (!title) {
            toast(cfg.titleRequiredLabel || 'Title is required.', 'error');
            return;
        }
        api('project-card-save', {
            id: currentCardId,
            title: title,
            description: card.description || '',
            assignee_id: card.assignee_id || 0,
            due_date: card.due_date || '',
            priority: card.priority || 'medium'
        }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            currentCard.title = title;
            toast(cfg.titleSavedLabel || 'Title updated.');
            updateBoardCardJson();
            closeCardDetail();
            var cardEl = document.querySelector('.project-card[data-project-card-id="' + currentCardId + '"]');
            var nameEl = cardEl ? cardEl.querySelector('.project-card-title') : null;
            if (nameEl) nameEl.textContent = title;
        });
    }

    function deleteCard() {
        if (currentCardId <= 0) return;
        if (!confirmAction((cfg.deleteCardConfirm || 'Delete this card?') + ' ' + currentCard.title)) return;
        api('project-card-delete', { id: currentCardId }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            closeCardDetail();
            location.reload();
        });
    }

    function handleDetailSave() {
        if (currentCardId <= 0) {
            ensureQuill();
            createCard(commentEditor ? commentEditor.root.innerHTML : '');
            return;
        }
        saveTitle();
    }

    function saveAssignee(assigneeId) {
        if (currentCardId <= 0) return;
        var card = currentCard || {};
        api('project-card-save', {
            id: currentCardId,
            title: titleValue() || card.title || '',
            description: card.description || '',
            assignee_id: assigneeId ? parseInt(assigneeId, 10) || 0 : 0,
            due_date: card.due_date || '',
            priority: card.priority || 'medium'
        }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            toast(cfg.assigneeSavedLabel || 'Assignee updated.');
            currentCard.assignee_id = assigneeId ? (parseInt(assigneeId, 10) || 0) : 0;
            var sel = modal.querySelector('[data-project-card-assignee-select]');
            if (sel) {
                var option = sel.options[sel.selectedIndex];
                currentCard.assignee_name = option && option.value !== '' ? option.text : '';
            }
            updateBoardCardJson();
            refreshDetail();
        });
    }

    function updateBoardCardJson() {
        if (opener && opener.hasAttribute('data-open-work-card')) changedWorkCard = true;
        var cardEl = document.querySelector('.project-card[data-project-card-id="' + currentCardId + '"]');
        if (!cardEl) return;
        cardEl.setAttribute('data-project-card-json', JSON.stringify(currentCard));
        var chip = cardEl.querySelector('.project-card-assignee');
        if (currentCard.assignee_name) {
            if (chip) {
                chip.innerHTML = userIcon() + esc(currentCard.assignee_name);
            } else {
                var meta = cardEl.querySelector('.project-card-meta');
                if (meta) {
                    var span = document.createElement('span');
                    span.className = 'project-card-assignee';
                    span.innerHTML = userIcon() + esc(currentCard.assignee_name);
                    meta.appendChild(span);
                }
            }
        } else if (chip) {
            chip.remove();
        }

        var due = currentCard.due_date || '';
        var dueChip = cardEl.querySelector('.project-card-due');
        var cardTop = cardEl.querySelector('.project-card-top');
        if (due) {
            var label = formatDueDateLabel(due);
            var overdue = new Date(String(due).replace(' ', 'T')).getTime() < Date.now();
            if (dueChip) {
                dueChip.textContent = label;
                dueChip.classList.toggle('overdue', overdue);
            } else if (cardTop) {
                var dueSpan = document.createElement('span');
                dueSpan.className = 'project-card-due' + (overdue ? ' overdue' : '');
                dueSpan.textContent = label;
                cardTop.appendChild(dueSpan);
            }
        } else if (dueChip) {
            dueChip.remove();
        }
    }

    function formatDueDateLabel(value) {
        var date = new Date(String(value).replace(' ', 'T'));
        if (isNaN(date.getTime())) return esc(value);
        function pad(n) { return n < 10 ? '0' + n : '' + n; }
        return pad(date.getDate()) + '/' + pad(date.getMonth() + 1) + '/' + date.getFullYear() +
            ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
    }

    function saveDue(dueValue) {
        if (currentCardId <= 0) return;
        var card = currentCard || {};
        var due = dueValue || '';
        if (due) {
            due = due.replace('T', ' ');
            if (due.length === 16) due += ':00';
        }
        api('project-card-save', {
            id: currentCardId,
            title: titleValue() || card.title || '',
            description: card.description || '',
            assignee_id: card.assignee_id || 0,
            due_date: due,
            priority: card.priority || 'medium'
        }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                syncDueInput();
                return;
            }
            toast(cfg.dueSavedLabel || 'Due date updated.');
            currentCard.due_date = due;
            updateBoardCardJson();
            refreshDetail();
        });
    }

    function refreshDetail() {
        var sequence = loadSequence;
        readCardDetail(currentCardId).then(function (data) {
            if (sequence !== loadSequence) return;
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            var wasEditingDescription = !modal.querySelector('[data-project-card-description-editor-wrap]').classList.contains('hidden');
            currentCard = data.card || currentCard;
            renderDetail(data);
            if (wasEditingDescription) setDescriptionEditor(true);
        });
    }

    function uploadAttachment() {
        var input = modal.querySelector('[data-project-attachment-input]');
        if (!input || !input.files || !input.files.length) {
            toast(cfg.selectFileLabel || 'Select a file first.', 'error');
            return;
        }
        var file = input.files[0];
        var button = modal.querySelector('[data-project-action="card-attachment-upload"]');
        if (button) button.disabled = true;
        uploadFile(currentCardId, file).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
            } else {
                toast(cfg.attachmentUploadedLabel || 'Attachment uploaded.');
                input.value = '';
                refreshDetail();
            }
            if (button) button.disabled = false;
        });
    }

    function deleteAttachment(attachmentId) {
        if (!confirmAction(cfg.deleteAttachmentConfirm || 'Delete this attachment?')) return;
        api('project-card-attachment-delete', { id: attachmentId }).then(function (data) {
            if (data && data.error) {
                toast(data.error, 'error');
                return;
            }
            toast(cfg.attachmentDeletedLabel || 'Attachment deleted.');
            refreshDetail();
        });
    }

    // --- Icons (feather-compatible paths, module-scoped) ---

    function editIcon() {
        return '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>';
    }

    function trashIcon() {
        return '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
    }

    function paperclipIcon() {
        return '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path></svg>';
    }

    function userIcon() {
        return '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>';
    }

    // --- Event wiring (delegated) ---

    modal.addEventListener('click', function (event) {
        var actionEl = event.target.closest('[data-project-action]');
        if (!actionEl) return;
        var action = actionEl.getAttribute('data-project-action');
        var cardId = actionEl.getAttribute('data-project-card-id');
        var commentId = actionEl.getAttribute('data-project-comment-id');
        var checklistId = actionEl.getAttribute('data-project-checklist-id');
        var itemId = actionEl.getAttribute('data-project-item-id');
        var attachmentId = actionEl.getAttribute('data-project-attachment-id');

        switch (action) {
            case 'card-detail-close':
            case 'card-detail-cancel':
                closeCardDetail();
                break;
            case 'card-detail-save':
                handleDetailSave();
                break;
            case 'card-detail-delete':
                deleteCard();
                break;
            case 'card-description-edit':
                setDescriptionEditor(true);
                break;
            case 'card-description-save':
                saveDescription();
                break;
            case 'card-comment-save':
                saveComment();
                break;
            case 'card-comment-edit':
                beginCommentEdit(commentId);
                break;
            case 'card-comment-delete':
                deleteComment(commentId);
                break;
            case 'card-checklist-save':
                saveChecklist();
                break;
            case 'card-checklist-delete':
                deleteChecklist(checklistId);
                break;
            case 'card-checklist-item-save':
                saveChecklistItem(checklistId);
                break;
            case 'card-checklist-item-delete':
                deleteChecklistItem(itemId);
                break;
            case 'card-attachment-upload':
                uploadAttachment();
                break;
            case 'card-attachment-delete':
                deleteAttachment(attachmentId);
                break;
        }
    });

    modal.addEventListener('change', function (event) {
        var box = event.target.closest('[data-project-action="card-checklist-item-toggle"]');
        if (box) {
            var itemId = box.getAttribute('data-project-item-id');
            if (!itemId) return;
            toggleChecklistItem(itemId, box.checked);
            return;
        }
        var assigneeSel = event.target.closest('[data-project-card-assignee-select]');
        if (assigneeSel) {
            saveAssignee(assigneeSel.value || '');
            return;
        }
        var dueInput = event.target.closest('[data-project-card-due-input]');
        if (dueInput) {
            saveDue(dueInput.value || '');
        }
    });

    document.addEventListener('click', function (event) {
        var workCard = event.target.closest('[data-open-work-card]');
        if (workCard && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            openCardDetail(workCard.dataset.openWorkCard, { opener: workCard });
            return;
        }
        // A card click opens the full detail modal. A click right after a
        // drag (HTML5 DnD) must be ignored, and the mobile move select keeps
        // its own behaviour.
        if (window.projectSuppressCardClick) return;
        if (event.target.closest('.project-mobile-move')) return;
        var card = event.target.closest('.project-card');
        if (!card || !card.getAttribute('data-project-card-id')) return;
        openCardDetail(card.getAttribute('data-project-card-id'), { opener: card });
    });

    document.addEventListener('keydown', function (event) {
        if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('article.project-card')) {
            event.preventDefault();
            openCardDetail(event.target.dataset.projectCardId, { opener: event.target });
            return;
        }
        if (event.key === 'Escape' && !modal.classList.contains('hidden')) {
            closeCardDetail();
        }
    });

    var requestedCard = document.querySelector('[data-project-board][data-open-card]');
    if (requestedCard && Number(requestedCard.dataset.openCard)) openCardDetail(requestedCard.dataset.openCard);

    // "Add card" uses this modal as the full create surface.
    window.openProjectCardCreate = function (listId) {
        openCardDetail(0, { listId: listId });
    };
})();
