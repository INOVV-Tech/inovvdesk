// F03-T14: fresh install and upgrade register organization_executive_access; the upgrade repairs and reports
// team/company divergence and is a no-op the second time.
const { test, expect } = require('@playwright/test');
const { dockerExec } = require('./helpers');
const { webContainer } = require('./env');
const F = require('./f03-fixtures');
const { fixture, dbQuery, insert, scalar, count, organization, phpAs, sql } = F;

test.afterAll(() => require('./f03-fixtures').resetPilotData());

const upgrade = () => dockerExec(webContainer, ['php', '/var/www/html/upgrade.php']);
const foreignKeys = () => count(`information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()
  AND TABLE_NAME='organization_executive_access' AND CONSTRAINT_NAME IN ('fk_org_executive_org','fk_org_executive_user')`);

test('@f03-t14 upgrade and fresh-install schema for executive access and the team company invariant', async () => {
  const f = fixture(), company = organization(f.name + ' Upgrade');
  // Legacy data written before the invariant: a team without a company under a company project, and a conflict.
  const root = insert(`INSERT INTO project_boards (name,created_by,organization_id) VALUES (${sql(f.name + ' Root')},${f.adminId},${company})`);
  const loose = insert(`INSERT INTO project_boards (name,created_by,parent_board_id) VALUES (${sql(f.name + ' Loose team')},${f.adminId},${root})`);
  const orphanRoot = insert(`INSERT INTO project_boards (name,created_by) VALUES (${sql(f.name + ' No company root')},${f.adminId})`);
  const conflict = insert(`INSERT INTO project_boards (name,created_by,parent_board_id,organization_id) VALUES (${sql(f.name + ' Conflict team')},${f.adminId},${orphanRoot},${company})`);
  try {
    dbQuery('DROP TABLE IF EXISTS organization_executive_access');
    const first = upgrade();
    expect(first).toContain('OK: Created table `organization_executive_access`');
    expect(first).toMatch(/OK: Aligned \d+ team\(s\) with their project company/);
    expect(first).toContain('WARN: Team #' + conflict + ' has a different company');
    expect(first).not.toMatch(/ERROR: Project hierarchy|Fatal error|Parse error/);
    expect(Number(scalar('SELECT organization_id FROM project_boards WHERE id=' + loose))).toBe(company);
    expect(foreignKeys()).toBe(2);
    // Second run: nothing to create or align; the conflict is reported again, never changed.
    const second = upgrade();
    expect(second).not.toContain('organization_executive_access');
    expect(second).not.toContain('Aligned');
    expect(second).toContain('WARN: Team #' + conflict + ' has a different company');
    expect(Number(scalar('SELECT organization_id FROM project_boards WHERE id=' + conflict))).toBe(company);
    // Fresh install: the schema.sql statement alone creates the same table.
    dbQuery('DROP TABLE organization_executive_access');
    expect(phpAs(0, `$sql = file_get_contents(BASE_PATH.'/includes/schema.sql');
      preg_match('/CREATE TABLE IF NOT EXISTS organization_executive_access \\(.*?\\) ENGINE=InnoDB[^;]*;/s', $sql, $m);
      get_db()->exec($m[0]); echo json_encode(true);`)).toBe(true);
    expect(foreignKeys()).toBe(2);
    expect(count(`information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='organization_executive_access' AND INDEX_NAME='PRIMARY'`)).toBe(2);
  } finally {
    dbQuery(`DELETE FROM project_boards WHERE id IN (${conflict},${loose}); DELETE FROM project_boards WHERE id IN (${root},${orphanRoot})`);
    dbQuery(`CREATE TABLE IF NOT EXISTS organization_executive_access (organization_id INT NOT NULL, user_id INT NOT NULL, granted_by INT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (organization_id, user_id), INDEX idx_org_executive_user (user_id),
      CONSTRAINT fk_org_executive_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
      CONSTRAINT fk_org_executive_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  }
});
