-- FoxDesk Database Schema
-- Compatible with MySQL 5.7+ and MariaDB 10.2+

-- Organizations table
CREATE TABLE IF NOT EXISTS organizations (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    ico VARCHAR(20),
    address TEXT,
    contact_email VARCHAR(255),
    contact_phone VARCHAR(50),
    notes TEXT,
    logo TEXT,
    billable_rate DECIMAL(10,2) DEFAULT 0,
    is_active TINYINT(1) DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_name (name),
    INDEX idx_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Users table
CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password VARCHAR(255) NOT NULL,
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100),
    contact_phone VARCHAR(50),
    notes TEXT,
    role ENUM('user', 'agent', 'admin') DEFAULT 'user',
    cost_rate DECIMAL(10,2) DEFAULT 0,
    billable_rate DECIMAL(10,2) DEFAULT 0,
    permissions TEXT,
    dashboard_layout TEXT NULL,
    organization_id INT,
    avatar TEXT,
    language VARCHAR(5) DEFAULT 'pt',
    email_notifications_enabled TINYINT(1) DEFAULT 1,
    in_app_notifications_enabled TINYINT(1) DEFAULT 1,
    in_app_sound_enabled TINYINT(1) DEFAULT 0,
    is_active TINYINT(1) DEFAULT 1,
    deleted_at DATETIME NULL,
    reset_token VARCHAR(100),
    reset_token_expires DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    totp_secret VARCHAR(64) NULL,
    totp_enabled TINYINT(1) DEFAULT 0,
    totp_backup_codes TEXT NULL,
    last_notifications_seen_at DATETIME NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL,
    INDEX idx_email (email),
    INDEX idx_role (role),
    INDEX idx_reset_token (reset_token),
    INDEX idx_organization (organization_id),
    INDEX idx_name (first_name, last_name),
    INDEX idx_deleted_at (deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Public signup links for company/client onboarding
CREATE TABLE IF NOT EXISTS company_signup_links (
    id INT AUTO_INCREMENT PRIMARY KEY,
    organization_id INT NOT NULL,
    token_hash CHAR(64) NOT NULL,
    label VARCHAR(255) NULL,
    max_uses INT NULL,
    used_count INT NOT NULL DEFAULT 0,
    expires_at DATETIME NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    revoked_at DATETIME NULL,
    UNIQUE KEY uniq_company_signup_token_hash (token_hash),
    INDEX idx_company_signup_org (organization_id),
    INDEX idx_company_signup_active (is_active),
    INDEX idx_company_signup_expires (expires_at),
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Statuses table
CREATE TABLE IF NOT EXISTS statuses (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    slug VARCHAR(100) NOT NULL UNIQUE,
    color VARCHAR(7) DEFAULT '#0a84ff',
    sort_order INT DEFAULT 0,
    is_default TINYINT(1) DEFAULT 0,
    is_closed TINYINT(1) DEFAULT 0,
    status_group VARCHAR(20) NULL DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_slug (slug),
    INDEX idx_order (sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Priorities table
CREATE TABLE IF NOT EXISTS priorities (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    slug VARCHAR(100) NOT NULL UNIQUE,
    color VARCHAR(7) DEFAULT '#0a84ff',
    icon VARCHAR(50) DEFAULT 'fa-flag',
    sort_order INT DEFAULT 0,
    is_default TINYINT(1) DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_slug (slug),
    INDEX idx_order (sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ticket types table
CREATE TABLE IF NOT EXISTS ticket_types (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    slug VARCHAR(100) NOT NULL UNIQUE,
    icon VARCHAR(50) DEFAULT 'fa-file-alt',
    color VARCHAR(7) DEFAULT '#0a84ff',
    sort_order INT DEFAULT 0,
    is_default TINYINT(1) DEFAULT 0,
    is_active TINYINT(1) DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_slug (slug),
    INDEX idx_order (sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tickets table
CREATE TABLE IF NOT EXISTS tickets (
    id INT AUTO_INCREMENT PRIMARY KEY,
    project_card_id INT NULL,
    project_id INT NULL,
    front_id_at_entry INT NULL,
    audience ENUM('support','project_internal') NOT NULL DEFAULT 'support',
    hash VARCHAR(16) NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    type VARCHAR(100) DEFAULT 'general',
    priority_id INT,
    user_id INT NOT NULL,
    organization_id INT,
    status_id INT NOT NULL,
    ticket_type_id INT,
    source VARCHAR(20) DEFAULT 'web',
    is_archived TINYINT(1) DEFAULT 0,
    assignee_id INT,
    due_date DATETIME,
    custom_billable_rate DECIMAL(10,2) NULL DEFAULT NULL,
    tags TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL,
    FOREIGN KEY (status_id) REFERENCES statuses(id),
    FOREIGN KEY (priority_id) REFERENCES priorities(id) ON DELETE SET NULL,
    FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (ticket_type_id) REFERENCES ticket_types(id) ON DELETE SET NULL,
    UNIQUE INDEX idx_hash (hash),
    INDEX idx_user (user_id),
    INDEX idx_organization (organization_id),
    INDEX idx_status (status_id),
    INDEX idx_priority (priority_id),
    INDEX idx_type (type),
    INDEX idx_archived (is_archived),
    INDEX idx_created (created_at),
    INDEX idx_assignee (assignee_id),
    INDEX idx_due_date (due_date),
    INDEX idx_ticket_type (ticket_type_id),
    INDEX idx_source (source),
    INDEX idx_updated (updated_at),
    FULLTEXT INDEX idx_ticket_search (title, description)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Comments table
CREATE TABLE IF NOT EXISTS comments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    user_id INT NOT NULL,
    content TEXT NOT NULL,
    is_internal TINYINT(1) DEFAULT 0,
    time_spent INT DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_ticket (ticket_id),
    INDEX idx_user (user_id),
    INDEX idx_ticket_created (ticket_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ticket time tracking entries
CREATE TABLE IF NOT EXISTS ticket_time_entries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    project_card_id INT NULL,
    project_id INT NULL,
    front_id_at_entry INT NULL,
    audience ENUM('support','project_internal') NOT NULL DEFAULT 'support',
    -- NULL only for project hours recorded before the card's completion ticket exists.
    ticket_id INT NULL,
    user_id INT NOT NULL,
    comment_id INT,
    started_at DATETIME NOT NULL,
    ended_at DATETIME DEFAULT NULL,
    paused_at DATETIME DEFAULT NULL,
    paused_seconds INT DEFAULT 0,
    duration_minutes INT DEFAULT 0,
    is_billable TINYINT(1) DEFAULT 1,
    billable_rate DECIMAL(10,2) DEFAULT 0,
    cost_rate DECIMAL(10,2) DEFAULT 0,
    is_manual TINYINT(1) DEFAULT 0,
    summary TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE SET NULL,
    INDEX idx_ticket (ticket_id),
    INDEX idx_user (user_id),
    INDEX idx_comment (comment_id),
    INDEX idx_started (started_at),
    INDEX idx_ended (ended_at),
    INDEX idx_time_project_card (project_card_id),
    INDEX idx_time_project_started (project_id, started_at),
    INDEX idx_created (created_at),
    CONSTRAINT chk_tte_origin CHECK ((audience='support' AND project_card_id IS NULL AND ticket_id IS NOT NULL)
        OR (audience='project_internal' AND project_card_id IS NOT NULL AND project_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-agent/client billable rate overrides for time reports
CREATE TABLE IF NOT EXISTS agent_client_billable_rates (
    id INT AUTO_INCREMENT PRIMARY KEY,
    organization_id INT NOT NULL,
    user_id INT NOT NULL,
    billable_rate DECIMAL(10,2) NOT NULL DEFAULT 0,
    notes TEXT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_agent_client_rate (organization_id, user_id),
    INDEX idx_organization (organization_id),
    INDEX idx_user (user_id),
    INDEX idx_active (is_active),
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Attachments table
CREATE TABLE IF NOT EXISTS attachments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    comment_id INT,
    filename VARCHAR(255) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100),
    file_size BIGINT,
    uploaded_by INT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE SET NULL,
    FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_ticket (ticket_id),
    INDEX idx_comment (comment_id),
    INDEX idx_uploaded_by (uploaded_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ticket shares table (public links)
CREATE TABLE IF NOT EXISTS ticket_shares (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    created_by INT,
    expires_at DATETIME,
    is_revoked TINYINT(1) DEFAULT 0,
    last_accessed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_ticket (ticket_id),
    INDEX idx_revoked (is_revoked),
    INDEX idx_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Report shares table (public links)
CREATE TABLE IF NOT EXISTS report_shares (
    id INT AUTO_INCREMENT PRIMARY KEY,
    organization_id INT NOT NULL,
    report_template_id INT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    share_secret VARCHAR(64) NULL,
    created_by INT,
    expires_at DATETIME,
    is_revoked TINYINT(1) DEFAULT 0,
    last_accessed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_org (organization_id),
    INDEX idx_report_template (report_template_id),
    INDEX idx_revoked (is_revoked),
    INDEX idx_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ticket access table (internal shared access)
CREATE TABLE IF NOT EXISTS ticket_access (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    user_id INT NOT NULL,
    created_by INT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_ticket_user (ticket_id, user_id),
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_ticket (ticket_id),
    INDEX idx_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ticket participants (staff collaborators distinct from the assignee)
CREATE TABLE IF NOT EXISTS ticket_participants (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    user_id INT NOT NULL,
    created_by INT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_ticket_participant (ticket_id, user_id),
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_ticket (ticket_id),
    INDEX idx_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Activity log table
CREATE TABLE IF NOT EXISTS activity_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    user_id INT,
    action VARCHAR(50) NOT NULL,
    details TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_ticket (ticket_id),
    INDEX idx_user (user_id),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Rate limits table
CREATE TABLE IF NOT EXISTS rate_limits (
    id INT AUTO_INCREMENT PRIMARY KEY,
    rate_key VARCHAR(50) NOT NULL,
    ip_address VARCHAR(45) NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    window_start DATETIME NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_rate_ip (rate_key, ip_address),
    INDEX idx_window (window_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Security log table
CREATE TABLE IF NOT EXISTS security_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    event_type VARCHAR(50) NOT NULL,
    user_id INT NULL,
    ip_address VARCHAR(45) NOT NULL,
    context TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_event (event_type),
    INDEX idx_user (user_id),
    INDEX idx_created (created_at),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Settings table
CREATE TABLE IF NOT EXISTS settings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    setting_key VARCHAR(100) NOT NULL UNIQUE,
    setting_value TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_key (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Email templates table
CREATE TABLE IF NOT EXISTS email_templates (
    id INT AUTO_INCREMENT PRIMARY KEY,
    template_key VARCHAR(100) NOT NULL,
    language VARCHAR(5) DEFAULT 'en',
    subject VARCHAR(255) NOT NULL,
    body TEXT NOT NULL,
    is_active TINYINT(1) DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_key_lang (template_key, language),
    INDEX idx_key (template_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Recurring tasks table
CREATE TABLE IF NOT EXISTS recurring_tasks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    ticket_type_id INT,
    organization_id INT,
    assigned_user_id INT,
    priority_id INT,
    status_id INT NOT NULL,
    recurrence_type ENUM('daily', 'weekly', 'monthly', 'yearly') DEFAULT 'weekly',
    recurrence_interval INT DEFAULT 1,
    recurrence_day_of_week TINYINT,
    recurrence_day_of_month TINYINT,
    recurrence_month TINYINT,
    start_date DATE NOT NULL,
    end_date DATE,
    next_run_date DATETIME,
    last_run_date DATETIME,
    send_email_notification TINYINT(1) DEFAULT 0,
    is_active TINYINT(1) DEFAULT 1,
    created_by_user_id INT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (ticket_type_id) REFERENCES ticket_types(id) ON DELETE SET NULL,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL,
    FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (priority_id) REFERENCES priorities(id) ON DELETE SET NULL,
    FOREIGN KEY (status_id) REFERENCES statuses(id),
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_active (is_active),
    INDEX idx_next_run (next_run_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Report templates table
CREATE TABLE IF NOT EXISTS report_templates (
    id INT AUTO_INCREMENT PRIMARY KEY,
    uuid CHAR(36) NOT NULL UNIQUE,
    organization_id INT NOT NULL,
    created_by_user_id INT,
    title VARCHAR(255) NOT NULL,
    report_language VARCHAR(5) DEFAULT 'pt',
    date_from DATE NOT NULL,
    date_to DATE NOT NULL,
    executive_summary TEXT,
    show_financials TINYINT(1) DEFAULT 1,
    show_team_attribution TINYINT(1) DEFAULT 1,
    show_cost_breakdown TINYINT(1) DEFAULT 0,
    custom_billable_rate DECIMAL(10,2) NULL DEFAULT NULL,
    group_by VARCHAR(50) DEFAULT 'none',
    rounding_minutes INT DEFAULT 15,
    theme_color VARCHAR(50),
    hide_branding TINYINT(1) DEFAULT 0,
    is_draft TINYINT(1) DEFAULT 1,
    is_archived TINYINT(1) DEFAULT 0,
    expires_at DATETIME NULL,
    last_generated_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_org (organization_id),
    INDEX idx_uuid (uuid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Report snapshots table
CREATE TABLE IF NOT EXISTS report_snapshots (
    id INT AUTO_INCREMENT PRIMARY KEY,
    report_template_id INT NOT NULL,
    kpi_data JSON,
    chart_data JSON,
    generation_time_ms INT,
    generated_by_user_id INT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (report_template_id) REFERENCES report_templates(id) ON DELETE CASCADE,
    FOREIGN KEY (generated_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_template (report_template_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Debug log table
CREATE TABLE IF NOT EXISTS debug_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    channel VARCHAR(50) DEFAULT 'general',
    level VARCHAR(20) DEFAULT 'info',
    message TEXT,
    context JSON,
    user_id INT,
    ip_address VARCHAR(45),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_channel (channel),
    INDEX idx_level (level),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Page views table (lightweight user activity tracking)
CREATE TABLE IF NOT EXISTS page_views (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    page VARCHAR(50) NOT NULL,
    section VARCHAR(50) DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_user (user_id),
    INDEX idx_page (page),
    INDEX idx_created (created_at),
    INDEX idx_user_page (user_id, page)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Platform feedback from users
CREATE TABLE IF NOT EXISTS platform_feedback (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NULL,
    type ENUM('improvement','adjustment','bug','other') NOT NULL DEFAULT 'improvement',
    message TEXT NOT NULL,
    page_context VARCHAR(255) NULL,
    source_url VARCHAR(500) NULL,
    status ENUM('new','reviewed','closed') NOT NULL DEFAULT 'new',
    admin_note TEXT NULL,
    reviewed_by INT NULL,
    reviewed_at DATETIME NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_status_created (status, created_at),
    INDEX idx_user_created (user_id, created_at),
    INDEX idx_type_created (type, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Allowed inbound senders table
CREATE TABLE IF NOT EXISTS allowed_senders (
    id INT AUTO_INCREMENT PRIMARY KEY,
    type ENUM('email','domain') NOT NULL,
    value VARCHAR(255) NOT NULL,
    user_id INT NULL,
    active TINYINT(1) DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_type_value (type, value),
    INDEX idx_active (active),
    INDEX idx_user (user_id),
    CONSTRAINT fk_allowed_senders_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ticket messages from email ingest
CREATE TABLE IF NOT EXISTS ticket_messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_id INT NOT NULL,
    direction ENUM('in','out') NOT NULL DEFAULT 'in',
    user_id INT NULL,
    comment_id INT NULL,
    sender_email VARCHAR(255) NULL,
    subject VARCHAR(255) NULL,
    body_text MEDIUMTEXT,
    body_html MEDIUMTEXT NULL,
    body_html_raw MEDIUMTEXT NULL,
    raw_headers MEDIUMTEXT,
    message_id VARCHAR(255) NULL,
    in_reply_to VARCHAR(255) NULL,
    references_header TEXT NULL,
    mailbox VARCHAR(120) NULL,
    uid INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_ticket_messages_message_id (message_id),
    UNIQUE KEY uniq_ticket_messages_mailbox_uid (mailbox, uid),
    INDEX idx_ticket (ticket_id),
    INDEX idx_comment (comment_id),
    INDEX idx_user (user_id),
    INDEX idx_created (created_at),
    CONSTRAINT fk_ticket_messages_ticket FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    CONSTRAINT fk_ticket_messages_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
    CONSTRAINT fk_ticket_messages_comment FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Email message attachment metadata mapping
CREATE TABLE IF NOT EXISTS ticket_message_attachments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ticket_message_id INT NOT NULL,
    attachment_id INT NULL,
    filename VARCHAR(255) NOT NULL,
    mime VARCHAR(120) NULL,
    size INT DEFAULT 0,
    storage_path VARCHAR(500) NOT NULL,
    content_id VARCHAR(255) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_message (ticket_message_id),
    INDEX idx_attachment (attachment_id),
    CONSTRAINT fk_tma_message FOREIGN KEY (ticket_message_id) REFERENCES ticket_messages(id) ON DELETE CASCADE,
    CONSTRAINT fk_tma_attachment FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ingest logs for idempotency and troubleshooting
CREATE TABLE IF NOT EXISTS email_ingest_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    mailbox VARCHAR(120) NOT NULL,
    uid INT NOT NULL,
    message_id VARCHAR(255) NULL,
    status ENUM('processed','skipped','failed') NOT NULL,
    reason VARCHAR(100) NULL,
    error TEXT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_mailbox_uid (mailbox, uid),
    INDEX idx_message_id (message_id),
    INDEX idx_status_created (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Optional fast checkpoint per mailbox
CREATE TABLE IF NOT EXISTS email_ingest_state (
    mailbox VARCHAR(120) PRIMARY KEY,
    last_seen_uid INT DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- API tokens for agent/automation access
CREATE TABLE IF NOT EXISTS api_tokens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    token_hash CHAR(64) NOT NULL,
    token_prefix VARCHAR(10) NOT NULL,
    scopes_json TEXT NULL,
    expires_at DATETIME NULL,
    is_active TINYINT(1) DEFAULT 1,
    revoked_at DATETIME NULL,
    last_used_at DATETIME NULL,
    last_used_ip VARCHAR(45) NULL,
    last_used_user_agent VARCHAR(255) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_token_hash (token_hash),
    INDEX idx_user (user_id),
    INDEX idx_active (is_active),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS api_token_audit_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    token_id INT NULL,
    user_id INT NOT NULL,
    action VARCHAR(120) NOT NULL,
    method VARCHAR(10) NOT NULL,
    resource_type VARCHAR(80) NULL,
    resource_id INT NULL,
    status_code INT DEFAULT 200,
    request_id VARCHAR(64) NULL,
    idempotency_key VARCHAR(128) NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_token_created (token_id, created_at),
    INDEX idx_user_created (user_id, created_at),
    INDEX idx_action_created (action, created_at),
    FOREIGN KEY (token_id) REFERENCES api_tokens(id) ON DELETE SET NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS api_idempotency_keys (
    id INT AUTO_INCREMENT PRIMARY KEY,
    token_id INT NOT NULL,
    user_id INT NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL,
    action VARCHAR(120) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    response_json MEDIUMTEXT NULL,
    status_code INT DEFAULT 200,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL,
    UNIQUE KEY uniq_api_idempotency_token_key (token_id, action, idempotency_key),
    INDEX idx_expires (expires_at),
    FOREIGN KEY (token_id) REFERENCES api_tokens(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Notifications table
CREATE TABLE IF NOT EXISTS notifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    ticket_id INT NULL,
    type VARCHAR(50) NOT NULL DEFAULT 'info',
    actor_id INT NULL,
    data JSON NULL,
    is_read TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_user (user_id),
    INDEX idx_user_read (user_id, is_read),
    INDEX idx_ticket (ticket_id),
    INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Persistent application sessions
CREATE TABLE IF NOT EXISTS app_sessions (
    id VARCHAR(128) NOT NULL PRIMARY KEY,
    session_data MEDIUMBLOB NOT NULL,
    last_activity INT UNSIGNED NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_last_activity (last_activity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Project boards (Trello-style project management)
CREATE TABLE IF NOT EXISTS project_boards (
    parent_board_id INT NULL,
    CONSTRAINT fk_project_parent FOREIGN KEY (parent_board_id) REFERENCES project_boards(id) ON DELETE RESTRICT,
    workspace_enabled TINYINT(1) NOT NULL DEFAULT 0,
    objective TEXT NULL,
    manager_id INT NULL,
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    description TEXT NULL,
    color VARCHAR(7) DEFAULT '#0a84ff',
    organization_id INT NULL,
    is_archived TINYINT(1) NOT NULL DEFAULT 0,
    created_by INT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(id),
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL,
    INDEX idx_project_boards_created_by (created_by),
    INDEX idx_project_boards_archived (is_archived),
    INDEX idx_project_boards_organization (organization_id),
    INDEX idx_project_boards_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Project board members (per-board permission model: agent access is
-- membership-scoped; admins bypass membership)
CREATE TABLE IF NOT EXISTS project_board_members (
    project_role ENUM('viewer','contributor','manager') NULL,
    board_id INT NOT NULL,
    user_id INT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (board_id, user_id),
    FOREIGN KEY (board_id) REFERENCES project_boards(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_project_board_members_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Project board lists (columns)
CREATE TABLE IF NOT EXISTS project_lists (
    is_done TINYINT(1) NOT NULL DEFAULT 0,
    id INT AUTO_INCREMENT PRIMARY KEY,
    board_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (board_id) REFERENCES project_boards(id) ON DELETE CASCADE,
    INDEX idx_project_lists_board_order (board_id, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Workspace entities
CREATE TABLE IF NOT EXISTS project_fronts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    board_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    visibility ENUM('shared','restricted') NOT NULL,
    UNIQUE KEY (board_id,id),
    FOREIGN KEY (board_id) REFERENCES project_boards(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_front_members (
    front_id INT NOT NULL,
    user_id INT NOT NULL,
    PRIMARY KEY (front_id,user_id),
    FOREIGN KEY (front_id) REFERENCES project_fronts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_deliveries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    board_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    due_date DATE NOT NULL,
    owner_id INT NOT NULL,
    status ENUM('open','delivered') NOT NULL DEFAULT 'open',
    UNIQUE KEY (board_id,id),
    KEY (board_id,status,due_date,id),
    FOREIGN KEY (board_id) REFERENCES project_boards(id) ON DELETE CASCADE,
    FOREIGN KEY (owner_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_documents (
    id INT AUTO_INCREMENT PRIMARY KEY,
    board_id INT NOT NULL,
    front_id INT NULL,
    title VARCHAR(255) NOT NULL,
    url TEXT NULL,
    filename VARCHAR(255) NULL UNIQUE,
    original_name VARCHAR(255) NULL,
    FOREIGN KEY (board_id) REFERENCES project_boards(id) ON DELETE CASCADE,
    FOREIGN KEY (board_id,front_id) REFERENCES project_fronts(board_id,id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Project cards (tasks)
CREATE TABLE IF NOT EXISTS project_cards (
    front_id INT NULL,
    delivery_id INT NULL,
    CONSTRAINT fk_card_front_scope FOREIGN KEY (board_id,front_id) REFERENCES project_fronts(board_id,id),
    CONSTRAINT fk_card_delivery_scope FOREIGN KEY (board_id,delivery_id) REFERENCES project_deliveries(board_id,id),
    id INT AUTO_INCREMENT PRIMARY KEY,
    board_id INT NOT NULL,
    list_id INT NOT NULL,
    title VARCHAR(255) NOT NULL,
    description TEXT NULL,
    assignee_id INT NULL,
    due_date DATETIME NULL,
    priority VARCHAR(20) NOT NULL DEFAULT 'medium',
    is_archived TINYINT(1) NOT NULL DEFAULT 0,
    archived_at DATETIME NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_by INT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (board_id) REFERENCES project_boards(id) ON DELETE CASCADE,
    FOREIGN KEY (list_id) REFERENCES project_lists(id) ON DELETE CASCADE,
    FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by) REFERENCES users(id),
    INDEX idx_project_cards_board_list_order (board_id, list_id, sort_order),
    INDEX idx_project_cards_assignee (assignee_id),
    INDEX idx_project_cards_due (due_date),
    INDEX idx_project_cards_priority (priority),
    INDEX idx_project_cards_archived (is_archived)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Time entries keep their origin card. Added here because project_cards is created after ticket_time_entries;
-- guarded so a reinstall over existing tables stays idempotent and never fails on legacy dangling rows.
SET @fk_tte_project_card = (SELECT IF(COUNT(*) = 0 AND NOT EXISTS (SELECT 1 FROM ticket_time_entries e
        LEFT JOIN project_cards c ON c.id = e.project_card_id WHERE e.project_card_id IS NOT NULL AND c.id IS NULL),
    'ALTER TABLE ticket_time_entries ADD CONSTRAINT fk_tte_project_card FOREIGN KEY (project_card_id) REFERENCES project_cards(id) ON DELETE RESTRICT',
    'DO 0') FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'ticket_time_entries' AND CONSTRAINT_NAME = 'fk_tte_project_card');
PREPARE fk_tte_project_card_stmt FROM @fk_tte_project_card;
EXECUTE fk_tte_project_card_stmt;
DEALLOCATE PREPARE fk_tte_project_card_stmt;

-- Project card comments (internal, staff-only module)
CREATE TABLE IF NOT EXISTS project_card_comments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    card_id INT NOT NULL,
    author_id INT NULL,
    body TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (card_id) REFERENCES project_cards(id) ON DELETE CASCADE,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_project_card_comments_card (card_id),
    INDEX idx_project_card_comments_author (author_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Project card checklists (two levels: checklist -> items)
CREATE TABLE IF NOT EXISTS project_card_checklists (
    id INT AUTO_INCREMENT PRIMARY KEY,
    card_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (card_id) REFERENCES project_cards(id) ON DELETE CASCADE,
    INDEX idx_project_card_checklists_card (card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_card_checklist_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    checklist_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    is_checked TINYINT(1) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (checklist_id) REFERENCES project_card_checklists(id) ON DELETE CASCADE,
    INDEX idx_project_card_checklist_items_checklist (checklist_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Project card attachments (module-owned; the global attachments table is ticket-bound)
CREATE TABLE IF NOT EXISTS project_card_attachments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    card_id INT NOT NULL,
    filename VARCHAR(255) NOT NULL,
    original_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NULL,
    file_size BIGINT NULL,
    uploaded_by INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (card_id) REFERENCES project_cards(id) ON DELETE CASCADE,
    FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_project_card_attachments_card (card_id),
    INDEX idx_project_card_attachments_uploaded_by (uploaded_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS project_blockers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    card_id INT NOT NULL,
    reason TEXT NOT NULL,
    next_actor VARCHAR(255) NOT NULL,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    started_by INT NOT NULL,
    resolved_at DATETIME NULL,
    resolved_by INT NULL,
    active_slot TINYINT GENERATED ALWAYS AS (IF(resolved_at IS NULL,1,NULL)) STORED,
    UNIQUE KEY (card_id,active_slot),
    FOREIGN KEY (card_id) REFERENCES project_cards(id) ON DELETE CASCADE,
    FOREIGN KEY (started_by) REFERENCES users(id),
    FOREIGN KEY (resolved_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_card_ticket_links (
    id INT AUTO_INCREMENT PRIMARY KEY,
    card_id INT NOT NULL,
    ticket_id INT NOT NULL,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME NULL,
    active_slot TINYINT GENERATED ALWAYS AS (IF(ended_at IS NULL,1,NULL)) STORED,
    UNIQUE KEY (card_id,active_slot),
    FOREIGN KEY (card_id) REFERENCES project_cards(id) ON DELETE CASCADE,
    FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_card_operations (
    actor_id INT NOT NULL,
    operation_id VARBINARY(128) NOT NULL,
    content_hash CHAR(64) NOT NULL,
    result_json TEXT NULL,
    PRIMARY KEY (actor_id,operation_id),
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_card_history (
    id INT AUTO_INCREMENT PRIMARY KEY,
    card_id INT NOT NULL,
    actor_id INT NOT NULL,
    kind ENUM('completed','reopened','time_deleted') NOT NULL,
    front_id_at_entry INT NULL,
    reason TEXT NULL,
    entry_id INT NULL,
    ticket_id INT NULL,
    minutes INT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX (card_id,created_at),
    UNIQUE KEY (entry_id),
    INDEX (ticket_id),
    FOREIGN KEY (card_id) REFERENCES project_cards(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- F03: authorized executives per company (read-only access to that company's projects and teams).
-- Effective only while the user is an active agent who still belongs to the company.
CREATE TABLE IF NOT EXISTS organization_executive_access (
    organization_id INT NOT NULL,
    user_id INT NOT NULL,
    granted_by INT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (organization_id, user_id),
    INDEX idx_org_executive_user (user_id),
    CONSTRAINT fk_org_executive_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    CONSTRAINT fk_org_executive_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
