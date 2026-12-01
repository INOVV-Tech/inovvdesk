<?php
/**
 * Notification policy.
 *
 * Email is not an audit log. It should only be sent when the recipient likely
 * needs to act or when a customer-facing milestone happens.
 */

function should_send_ticket_email(string $event, array $ticket = [], array $actor = [], array $context = []): bool
{
    $event = function_exists('ticket_event_normalize') ? ticket_event_normalize($event) : $event;

    switch ($event) {
        case 'ticket.created':
        case 'ticket.customer_replied':
        case 'ticket.agent_replied':
        case 'ticket.assigned':
        case 'ticket.waiting_for_customer':
        case 'ticket.waiting_for_agent':
        case 'ticket.completed':
        case 'ticket.due_soon':
        case 'ticket.overdue':
        case 'ticket.mentioned':
            return true;

        case 'ticket.internal_note':
        case 'ticket.created.confirmation':
            return false;

        case 'ticket.status_changed':
            return should_send_status_change_email($ticket, $actor, $context);

        case 'ticket.updated':
            $field = strtolower(trim((string) ($context['field'] ?? '')));
            return in_array($field, ['assignee_id', 'assignee', 'customer_reply_required'], true);
    }

    return false;
}

function ticket_email_action_plan(array $events, array $context = []): array
{
    $normalized = [];
    foreach ($events as $event) {
        $event = function_exists('ticket_event_normalize')
            ? ticket_event_normalize((string) $event)
            : strtolower(trim((string) $event));
        if ($event !== '') {
            $normalized[] = $event;
        }
    }

    $has_public_reply = in_array('ticket.customer_replied', $normalized, true)
        || in_array('ticket.agent_replied', $normalized, true);
    $email_events = [];
    $suppressed = [];

    foreach ($normalized as $event) {
        if (in_array($event, $email_events, true)) {
            $suppressed[$event] = 'duplicate_event';
            continue;
        }

        if ($event === 'ticket.internal_note') {
            $suppressed[$event] = 'internal_note_no_email';
            continue;
        }

        if ($event === 'ticket.created.confirmation') {
            if (!empty($context['requester_is_staff'])) {
                $suppressed[$event] = 'internal_requester_confirmation';
                continue;
            }
            $email_events[] = $event;
            continue;
        }

        if ($event === 'ticket.assigned' && !empty($context['assignment_is_self'])) {
            $suppressed[$event] = 'self_assignment';
            continue;
        }

        if ($event === 'ticket.status_changed' && $has_public_reply) {
            $suppressed[$event] = 'status_change_covered_by_reply';
            continue;
        }

        if ($event === 'ticket.created' && !empty($context['created_by_staff']) && !empty($context['actor_is_only_staff_recipient'])) {
            $suppressed[$event] = 'staff_creator_has_no_staff_recipient';
            continue;
        }

        $ticket = is_array($context['ticket'] ?? null) ? $context['ticket'] : [];
        $actor = is_array($context['actor'] ?? null) ? $context['actor'] : [];
        if (should_send_ticket_email($event, $ticket, $actor, $context)) {
            $email_events[] = $event;
            continue;
        }

        $suppressed[$event] = ticket_email_suppression_reason($event, $context);
    }

    if (count($email_events) > 1 && empty($context['allow_multiple_email_events'])) {
        $primary_event = ticket_email_primary_event($email_events);
        foreach ($email_events as $event) {
            if ($event !== $primary_event) {
                $suppressed[$event] = 'covered_by_' . str_replace('.', '_', $primary_event);
            }
        }
        $email_events = [$primary_event];
    }

    return [
        'email_events' => $email_events,
        'email_count' => count($email_events),
        'suppressed' => $suppressed,
    ];
}

function ticket_email_primary_event(array $events): string
{
    $priority = [
        'ticket.customer_replied' => 10,
        'ticket.agent_replied' => 10,
        'ticket.assigned' => 20,
        'ticket.mentioned' => 30,
        'ticket.overdue' => 40,
        'ticket.due_soon' => 50,
        'ticket.completed' => 60,
        'ticket.waiting_for_customer' => 70,
        'ticket.waiting_for_agent' => 80,
        'ticket.status_changed' => 90,
        'ticket.created.confirmation' => 100,
        'ticket.created' => 110,
    ];

    $best_event = (string) ($events[0] ?? '');
    $best_score = $priority[$best_event] ?? 999;
    foreach ($events as $event) {
        $event = (string) $event;
        $score = $priority[$event] ?? 999;
        if ($score < $best_score) {
            $best_event = $event;
            $best_score = $score;
        }
    }

    return $best_event;
}

function ticket_notification_user_id(array $user): int
{
    return (int) ($user['id'] ?? 0);
}

function ticket_notification_is_staff_user(array $user): bool
{
    return in_array((string) ($user['role'] ?? ''), ['admin', 'agent'], true);
}

function should_send_new_ticket_admin_email(array $ticket, array $admin, array $requester = [], array $context = []): bool
{
    if (empty($admin['email'])) {
        return false;
    }

    $admin_id = ticket_notification_user_id($admin);
    $requester_id = ticket_notification_user_id($requester);
    $ticket_user_id = (int) ($ticket['user_id'] ?? 0);

    if ($admin_id > 0 && ($admin_id === $requester_id || $admin_id === $ticket_user_id)) {
        return false;
    }

    if (!empty($requester['email']) && strcasecmp((string) $admin['email'], (string) $requester['email']) === 0) {
        return false;
    }

    $assignee_id = (int) ($ticket['assignee_id'] ?? 0);
    if ($assignee_id > 0 && $admin_id > 0 && $admin_id === $assignee_id) {
        return false;
    }

    return should_send_ticket_email('ticket.created', $ticket, $requester, $context);
}

function should_send_ticket_confirmation_email(array $ticket, array $requester, array $actor = [], array $context = []): bool
{
    if (empty($requester['email'])) {
        return false;
    }

    if (ticket_notification_is_staff_user($requester)) {
        return false;
    }

    return should_send_ticket_email('ticket.created', $ticket, $actor, $context);
}

function should_send_ticket_assignment_email(array $ticket, array $assigned_agent, array $assigner, array $context = []): bool
{
    if (empty($assigned_agent['email'])) {
        return false;
    }

    $assigned_id = ticket_notification_user_id($assigned_agent);
    $assigner_id = ticket_notification_user_id($assigner);
    if ($assigned_id <= 0) {
        return false;
    }

    if ($assigner_id > 0 && $assigner_id === $assigned_id) {
        return false;
    }

    return should_send_ticket_email('ticket.assigned', $ticket, $assigner, $context);
}

function should_send_status_change_email(array $ticket, array $actor, array $context): bool
{
    $comment = trim(strip_tags((string) ($context['comment_text'] ?? '')));
    $time_spent = (int) ($context['time_spent'] ?? 0);
    if ($comment !== '' || $time_spent > 0) {
        return true;
    }

    $old_status = is_array($context['old_status'] ?? null) ? $context['old_status'] : [];
    $new_status = is_array($context['new_status'] ?? null) ? $context['new_status'] : [];
    $old_group = function_exists('ticket_status_group_from_status') ? ticket_status_group_from_status($old_status) : '';
    $new_group = function_exists('ticket_status_group_from_status') ? ticket_status_group_from_status($new_status) : '';

    if ($new_group === '' || $new_group === $old_group) {
        return false;
    }

    return in_array($new_group, ['waiting', 'done'], true);
}

function ticket_email_suppression_reason(string $event, array $context = []): string
{
    $event = function_exists('ticket_event_normalize') ? ticket_event_normalize($event) : $event;
    if ($event === 'ticket.status_changed') {
        return 'status_change_not_actionable';
    }
    if ($event === 'ticket.updated') {
        return 'field_update_not_actionable';
    }
    return 'event_not_email_actionable';
}

/**
 * Project card notification policy (module-owned; cards are not tickets).
 *
 * Cards live in their own tables, so their email decisions are pure policy
 * helpers here: normalize the event namespace, decide whether an email is
 * actionable, and explain suppressions. No ticket entities are involved.
 */
function project_card_event_normalize($event): string
{
    $event = trim(strtolower((string) $event));
    return in_array($event, [
        'project.card.assigned',
        'project.card.due_soon',
        'project.card.overdue',
        'project.card.created',
        'project.card.updated',
    ], true) ? $event : '';
}

function should_send_project_card_email(string $event, array $card = [], array $actor = [], array $context = []): bool
{
    $event = project_card_event_normalize($event);

    if (!empty($card['id']) && function_exists('project_can_read_card') && !empty($card['assignee_id'])) {
        $assignee = get_user((int) $card['assignee_id']);
        if (!$assignee || !project_can_read_card(project_card_get((int) $card['id']), $assignee)) {
            return false;
        }
    }

    switch ($event) {
        case 'project.card.assigned':
            if (!empty($context['assignment_is_self'])) {
                return false;
            }
            $assignee_id = (int) ($card['assignee_id'] ?? 0);
            $actor_id = (int) ($actor['id'] ?? 0);
            if ($assignee_id > 0 && $actor_id > 0 && $assignee_id === $actor_id) {
                return false;
            }
            return true;

        case 'project.card.due_soon':
            if (!empty($context['suppress_due']) || empty($card['assignee_id'])) {
                return false;
            }
            return true;

        case 'project.card.overdue':
            if (!empty($context['suppress_due']) || empty($card['assignee_id'])) {
                return false;
            }
            return true;
    }

    return false;
}

function project_card_email_suppression_reason(string $event, array $context = []): string
{
    $event = project_card_event_normalize($event);
    if ($event === 'project.card.assigned' && !empty($context['assignment_is_self'])) {
        return 'self_assignment';
    }
    if ($event === 'project.card.created' || $event === 'project.card.updated') {
        return 'card_update_not_actionable';
    }
    return 'event_not_email_actionable';
}
