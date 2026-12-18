<?php
/**
 * Canonical time ledger (wave 01, F01). See planning CANONICAL_TIME_CONTRACT v1 and docs/PROJECTS_MODULE.md.
 * One ticket_time_entries row is one interval of work, counted once; its id never changes.
 */

/**
 * Integrity probe for health checks and tests. Every V* count must be 0.
 * V1 support shape, V3 project shape (I1); V2 dangling card (I2); V4/V5 ticket and card agree (I3).
 * legacy_d2 counts pre-F01 support rows recorded on internal tickets: valid support rows, reported only.
 */
function time_entry_origin_violations(): array
{
    $count = static fn(string $where, string $join = '') => (int) (db_fetch_one(
        "SELECT COUNT(*) AS total FROM ticket_time_entries e $join WHERE $where")['total'] ?? 0);
    return [
        'V1' => $count("e.audience='support' AND (e.project_card_id IS NOT NULL OR e.ticket_id IS NULL)"),
        'V2' => $count('e.project_card_id IS NOT NULL AND c.id IS NULL', 'LEFT JOIN project_cards c ON c.id=e.project_card_id'),
        'V3' => $count("e.audience='project_internal' AND (e.project_card_id IS NULL OR e.project_id IS NULL OR NOT (c.board_id <=> e.project_id))",
            'LEFT JOIN project_cards c ON c.id=e.project_card_id'),
        'V4' => $count("e.audience='project_internal' AND t.audience='project_internal' AND NOT (t.project_card_id <=> e.project_card_id)",
            'JOIN tickets t ON t.id=e.ticket_id'),
        'V5' => $count("e.audience='project_internal' AND t.audience='support' AND NOT EXISTS
            (SELECT 1 FROM project_card_ticket_links l WHERE l.card_id=e.project_card_id AND l.ticket_id=e.ticket_id)",
            'JOIN tickets t ON t.id=e.ticket_id'),
        'legacy_d2' => $count("e.audience='support' AND t.audience='project_internal'", 'JOIN tickets t ON t.id=e.ticket_id'),
    ];
}
