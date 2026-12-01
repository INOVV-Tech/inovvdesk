# LESSONS - auto-maintained by scripts/lessons.py

> Machine-owned. Do NOT hand-edit. Changes are overwritten on the next `lessons.py` write.
> Canonical state lives in `.specs/lessons.json`. Edit lessons only via the script.
> promote_threshold=2 distinct features · window_days=45 · quarantine_threshold=2

## Confirmed (load these at Plan/Checks)

Corroborated across multiple features. Safe to apply as guidance.

_none_

## Candidates (under observation - do NOT load as guidance yet)

Seen once or not yet corroborated. Tracked, not trusted.

### L-001 - Execute cada operação com a sessão do papel que o critério identifica e confira a alteração persistida.
- signal: `ac_gap` · recurrence: 1 feature(s) · scope: `autorização` · harmful: 0
- features: project-workspace
- evidence: C4, C51 (verification.md, rodada 1) (autorização)
- last seen: 2026-12-01T03:46:06Z

### L-002 - Confira no navegador os contadores e a lista visível depois de cada mudança de estado.
- signal: `ac_gap` · recurrence: 1 feature(s) · scope: `interface` · harmful: 0
- features: project-workspace
- evidence: C6, C48 (verification.md, rodada 1) (interface)
- last seen: 2026-12-01T03:46:06Z

### L-003 - Use valores distinguíveis por campo para provar o conteúdo presente ou ausente na resposta.
- signal: `ac_gap` · recurrence: 1 feature(s) · scope: `interface` · harmful: 0
- features: project-workspace
- evidence: C28, C37 (verification.md, rodada 1) (interface)
- last seen: 2026-12-01T03:46:06Z

### L-004 - Exercite o percurso desde a entrada disponível ao usuário até o efeito persistido.
- signal: `spec_deviation` · recurrence: 1 feature(s) · scope: `integração` · harmful: 0
- features: project-workspace
- evidence: C30, C49, C56 (verification.md, rodada 1) (integração)
- last seen: 2026-12-01T03:46:06Z

### L-005 - Observe cada estado intermediário quando o critério distingue arquivamento e desativação.
- signal: `ac_gap` · recurrence: 1 feature(s) · scope: `histórico` · harmful: 0
- features: project-workspace
- evidence: C39 (verification.md, rodada 1) (histórico)
- last seen: 2026-12-01T03:46:06Z

### L-006 - Em um teste de rollback, comprove que a tentativa alcançou o ponto de falha entre as duas gravações.
- signal: `ac_gap` · recurrence: 1 feature(s) · scope: `transações` · harmful: 0
- features: project-workspace
- evidence: C53 (verification.md, rodada 1) (transações)
- last seen: 2026-12-01T03:46:06Z

## Quarantined (failed when applied - ignore)

A confirmed lesson that recurred alongside failure. Kept for the maintainer to review.

_none_
