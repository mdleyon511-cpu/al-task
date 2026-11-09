# AL Task — Entity Relationship Diagram (Phase 02)

Generated from the **actual schema** (`pg_constraint` of a database built from the 10 migrations). Every line below is a real foreign key; nothing is drawn that does not exist in SQL. `users` below is Supabase's `auth.users`.

- Tables: **39** · Foreign keys: **71**
- `||--o{` = one parent row to many child rows (a UNIQUE FK, e.g. `campaign_targeting.campaign_id`, makes it effectively one-to-one).

## Relationships overview

```mermaid
erDiagram
    profiles ||--o{ admin_activity_logs : "admin_user_id"
    admin_permissions ||--o{ admin_role_permissions : "permission_id"
    admin_roles ||--o{ admin_role_permissions : "role_id"
    admin_roles ||--o{ admin_user_roles : "role_id"
    profiles ||--o{ admin_user_roles : "assigned_by"
    profiles ||--o{ admin_user_roles : "user_id"
    announcements ||--o{ announcement_reads : "announcement_id"
    profiles ||--o{ announcement_reads : "user_id"
    profiles ||--o{ announcements : "created_by"
    campaigns ||--o{ campaign_targeting : "campaign_id"
    profiles ||--o{ campaigns : "advertiser_id"
    service_instruction_templates ||--o{ campaigns : "instruction_template_id"
    services ||--o{ campaigns : "service_id"
    wallet_transactions ||--o{ campaigns : "charge_transaction_id"
    exchange_rate_quotes ||--o{ deposit_requests : "quote_id"
    payment_methods ||--o{ deposit_requests : "payment_method_id"
    profiles ||--o{ deposit_requests : "reviewed_by"
    profiles ||--o{ deposit_requests : "user_id"
    wallet_transactions ||--o{ deposit_requests : "credit_transaction_id"
    payment_methods ||--o{ exchange_rate_quotes : "payment_method_id"
    profiles ||--o{ exchange_rate_quotes : "user_id"
    guide_categories ||--o{ guides : "category_id"
    profiles ||--o{ guides : "created_by"
    profiles ||--o{ network_account_evidence : "recorded_by"
    profiles ||--o{ network_account_evidence : "user_id"
    user_network_accounts ||--o{ network_account_evidence : "user_network_account_id"
    network_account_verification_requests ||--o{ network_account_verification_attempts : "request_id"
    profiles ||--o{ network_account_verification_attempts : "user_id"
    profiles ||--o{ network_account_verification_requests : "reviewed_by"
    profiles ||--o{ network_account_verification_requests : "user_id"
    user_network_accounts ||--o{ network_account_verification_requests : "user_network_account_id"
    profiles ||--o{ notifications : "user_id"
    platform_rules ||--o{ platform_rule_versions : "rule_id"
    profiles ||--o{ platform_rule_versions : "created_by"
    platform_rule_versions ||--o{ platform_rules : "published_version_id"
    campaigns ||--o{ pro_campaign_details : "campaign_id"
    networks ||--o{ pro_campaign_details : "network_id"
    users ||--o{ profiles : "id"
    profiles ||--o{ service_instruction_templates : "created_by"
    services ||--o{ service_instruction_templates : "service_id"
    networks ||--o{ services : "network_id"
    profiles ||--o{ site_settings : "updated_by"
    profiles ||--o{ support_messages : "sender_id"
    support_tickets ||--o{ support_messages : "ticket_id"
    profiles ||--o{ support_tickets : "closed_by"
    profiles ||--o{ support_tickets : "user_id"
    campaigns ||--o{ task_issue_reports : "campaign_id"
    profiles ||--o{ task_issue_reports : "reporter_id"
    profiles ||--o{ task_issue_reports : "reviewed_by"
    campaigns ||--o{ task_reservations : "campaign_id"
    profiles ||--o{ task_reservations : "worker_id"
    profiles ||--o{ task_reviews : "reviewer_id"
    task_submissions ||--o{ task_reviews : "submission_id"
    campaigns ||--o{ task_submissions : "campaign_id"
    profiles ||--o{ task_submissions : "worker_id"
    task_reservations ||--o{ task_submissions : "reservation_id"
    wallet_transactions ||--o{ task_submissions : "reward_transaction_id"
    achievement_definitions ||--o{ user_achievements : "achievement_id"
    profiles ||--o{ user_achievements : "user_id"
    networks ||--o{ user_network_accounts : "network_id"
    profiles ||--o{ user_network_accounts : "user_id"
    profiles ||--o{ user_roles : "user_id"
    profiles ||--o{ wallet_transactions : "created_by"
    profiles ||--o{ wallet_transactions : "user_id"
    wallets ||--o{ wallet_transactions : "wallet_id"
    profiles ||--o{ wallets : "user_id"
    payment_methods ||--o{ withdrawal_requests : "payment_method_id"
    profiles ||--o{ withdrawal_requests : "reviewed_by"
    profiles ||--o{ withdrawal_requests : "user_id"
    wallet_transactions ||--o{ withdrawal_requests : "hold_transaction_id"
    wallet_transactions ||--o{ withdrawal_requests : "settlement_transaction_id"
```

## Table definitions

```mermaid
erDiagram
    achievement_definitions {
        uuid id PK
        text code 
        achievement_type achievement_type 
        numeric threshold 
        text name 
        text description 
        integer sort_order 
        boolean is_active 
        timestamptz created_at 
        timestamptz updated_at 
    }
    admin_activity_logs {
        uuid id PK
        uuid admin_user_id FK
        text__ admin_role_codes 
        text action 
        text target_entity_type 
        text target_entity_id 
        jsonb before_data 
        jsonb after_data 
        jsonb request_metadata 
        timestamptz created_at 
    }
    admin_permissions {
        uuid id PK
        text code 
        text section 
        text description 
        timestamptz created_at 
    }
    admin_role_permissions {
        uuid role_id PK
        uuid permission_id PK
        timestamptz created_at 
    }
    admin_roles {
        uuid id PK
        text code 
        text name 
        text description 
        boolean is_system 
        timestamptz created_at 
        timestamptz updated_at 
    }
    admin_user_roles {
        uuid user_id PK
        uuid role_id PK
        uuid assigned_by FK
        timestamptz created_at 
    }
    announcement_reads {
        uuid announcement_id PK
        uuid user_id PK
        timestamptz read_at 
    }
    announcements {
        uuid id PK
        text title 
        text body 
        announcement_audience audience 
        boolean is_important 
        boolean is_published 
        timestamptz published_at 
        timestamptz expires_at 
        uuid created_by FK
        timestamptz created_at 
        timestamptz updated_at 
    }
    campaign_targeting {
        uuid campaign_id PK
        text country_code 
        text city 
        gender_type gender 
        timestamptz created_at 
    }
    campaigns {
        uuid id PK
        text campaign_code 
        uuid advertiser_id FK
        uuid service_id FK
        uuid instruction_template_id FK
        integer instructions_version 
        campaign_type campaign_type 
        review_mode review_mode 
        text target_url 
        integer quantity_total 
        integer submitted_count 
        numeric budget_total 
        numeric advertiser_price_snapshot 
        numeric worker_reward_snapshot 
        numeric platform_commission_snapshot 
        text instructions_snapshot 
        campaign_status status 
        uuid charge_transaction_id FK
        numeric unspent_amount_at_close 
        timestamptz created_at 
        timestamptz launched_at 
        timestamptz completed_at 
        timestamptz cancelled_at 
        timestamptz removed_at 
        timestamptz updated_at 
    }
    deposit_requests {
        uuid id PK
        text request_code 
        uuid user_id FK
        uuid payment_method_id FK
        uuid quote_id FK
        numeric amount_usd 
        text tx_hash 
        text screenshot_path 
        text note 
        request_status status 
        uuid reviewed_by FK
        timestamptz reviewed_at 
        text rejection_reason 
        uuid credit_transaction_id FK
        timestamptz created_at 
        timestamptz updated_at 
    }
    exchange_rate_quotes {
        uuid id PK
        uuid user_id FK
        uuid payment_method_id FK
        text asset 
        numeric rate_usd 
        text rate_source 
        timestamptz quoted_at 
        timestamptz expires_at 
        numeric usd_amount 
        numeric required_asset_amount 
        timestamptz created_at 
    }
    guide_categories {
        uuid id PK
        text name 
        text slug 
        text description 
        integer sort_order 
        boolean is_published 
        timestamptz created_at 
        timestamptz updated_at 
    }
    guides {
        uuid id PK
        uuid category_id FK
        text title 
        text slug 
        text content 
        announcement_audience audience 
        integer sort_order 
        boolean is_published 
        timestamptz published_at 
        uuid created_by FK
        timestamptz created_at 
        timestamptz updated_at 
    }
    network_account_evidence {
        uuid id PK
        uuid user_network_account_id FK
        uuid user_id FK
        uuid recorded_by FK
        verification_method source 
        boolean profile_photo_present 
        boolean profile_is_public 
        integer public_post_count 
        text observed_identifier 
        boolean identity_matches 
        smallint required_public_posts 
        text evidence_screenshot_path 
        timestamptz created_at 
        boolean meets_requirements 
    }
    network_account_verification_attempts {
        uuid id PK
        uuid request_id FK
        uuid user_id FK
        smallint attempt_number 
        text screenshot_path 
        verification_attempt_result result 
        text failure_reason 
        timestamptz created_at 
    }
    network_account_verification_requests {
        uuid id PK
        uuid user_network_account_id FK
        uuid user_id FK
        text code_hash 
        timestamptz expires_at 
        verification_request_status status 
        smallint attempts_used 
        verification_method verified_by_method 
        text screenshot_path 
        uuid reviewed_by FK
        timestamptz reviewed_at 
        text review_note 
        timestamptz created_at 
        timestamptz updated_at 
    }
    networks {
        uuid id PK
        text name 
        text slug 
        text logo_url 
        integer sort_order 
        boolean is_enabled 
        smallint min_public_posts 
        timestamptz created_at 
        timestamptz updated_at 
    }
    notifications {
        uuid id PK
        uuid user_id FK
        notification_type notification_type 
        text title 
        text message 
        text related_entity_type 
        uuid related_entity_id 
        boolean is_read 
        timestamptz read_at 
        timestamptz created_at 
    }
    payment_methods {
        uuid id PK
        text code 
        text asset 
        text blockchain_network 
        text display_name 
        text deposit_address 
        numeric min_amount 
        numeric max_amount 
        numeric network_fee 
        boolean is_enabled 
        integer sort_order 
        boolean withdrawal_enabled 
        numeric withdrawal_min_gross 
        numeric withdrawal_network_fee 
        timestamptz created_at 
        timestamptz updated_at 
    }
    platform_rule_versions {
        uuid id PK
        uuid rule_id FK
        integer version_number 
        text title 
        text content 
        boolean is_published 
        timestamptz published_at 
        uuid created_by FK
        timestamptz created_at 
    }
    platform_rules {
        uuid id PK
        text slug 
        text title 
        boolean is_active 
        uuid published_version_id FK
        timestamptz created_at 
        timestamptz updated_at 
    }
    pro_campaign_details {
        uuid campaign_id PK
        uuid network_id FK
        pro_campaign_category category 
        text title 
        text description 
        text proof_requirements 
        text review_guidelines 
        timestamptz created_at 
        timestamptz updated_at 
    }
    profiles {
        uuid id PK
        text username 
        text country 
        text country_code 
        text city 
        gender_type gender 
        text postcode 
        text primary_device 
        text hobby 
        date date_of_birth 
        text occupation 
        text preferred_language 
        text avatar_url 
        account_status account_status 
        timestamptz created_at 
        timestamptz updated_at 
    }
    service_instruction_templates {
        uuid id PK
        uuid service_id FK
        text title 
        text instructions 
        integer version 
        boolean is_active 
        uuid created_by FK
        timestamptz created_at 
        timestamptz updated_at 
    }
    services {
        uuid id PK
        uuid network_id FK
        text service_name 
        text service_slug 
        text service_category 
        numeric advertiser_price_per_1000 
        numeric worker_reward_per_1000 
        numeric platform_commission_per_1000 
        boolean is_enabled 
        timestamptz created_at 
        timestamptz updated_at 
    }
    site_settings {
        text key PK
        jsonb value 
        text description 
        boolean is_public 
        uuid updated_by FK
        timestamptz created_at 
        timestamptz updated_at 
    }
    support_messages {
        uuid id PK
        uuid ticket_id FK
        uuid sender_id FK
        message_sender_type sender_type 
        text body 
        timestamptz created_at 
    }
    support_tickets {
        uuid id PK
        text ticket_code 
        uuid user_id FK
        app_role panel_role 
        text subject 
        ticket_status status 
        timestamptz last_message_at 
        timestamptz closed_at 
        uuid closed_by FK
        timestamptz created_at 
        timestamptz updated_at 
    }
    task_issue_reports {
        uuid id PK
        uuid reporter_id FK
        uuid campaign_id FK
        task_issue_category category 
        text details 
        report_review_status review_status 
        uuid reviewed_by FK
        timestamptz reviewed_at 
        timestamptz created_at 
        timestamptz updated_at 
    }
    task_reservations {
        uuid id PK
        uuid campaign_id FK
        uuid worker_id FK
        reservation_status status 
        timestamptz reserved_at 
        timestamptz expires_at 
        timestamptz released_at 
        text release_reason 
        timestamptz created_at 
        timestamptz updated_at 
    }
    task_reviews {
        uuid id PK
        uuid submission_id FK
        review_type review_type 
        review_decision decision 
        uuid reviewer_id FK
        text reason 
        jsonb details 
        timestamptz created_at 
    }
    task_submissions {
        uuid id PK
        uuid campaign_id FK
        uuid worker_id FK
        uuid reservation_id FK
        text proof_screenshot_path 
        text proof_note 
        submission_status status 
        numeric reward_amount 
        uuid reward_transaction_id FK
        text rejection_reason 
        timestamptz submitted_at 
        timestamptz reviewed_at 
        timestamptz created_at 
        timestamptz updated_at 
    }
    user_achievements {
        uuid id PK
        uuid user_id FK
        uuid achievement_id FK
        achievement_status status 
        timestamptz earned_at 
        timestamptz revoked_at 
        timestamptz created_at 
    }
    user_network_accounts {
        uuid id PK
        uuid user_id FK
        uuid network_id FK
        text account_username 
        text account_url 
        text normalized_identifier 
        network_account_status status 
        boolean declared_profile_photo 
        boolean declared_profile_public 
        timestamptz verified_at 
        timestamptz unlinked_at 
        timestamptz created_at 
        timestamptz updated_at 
    }
    user_roles {
        uuid user_id PK
        app_role role PK
        timestamptz created_at 
    }
    wallet_transactions {
        uuid id PK
        uuid wallet_id FK
        uuid user_id FK
        wallet_transaction_type transaction_type 
        numeric available_delta 
        numeric reserved_delta 
        numeric available_balance_after 
        numeric reserved_balance_after 
        text reference 
        text idempotency_key 
        text related_entity_type 
        uuid related_entity_id 
        text description 
        jsonb metadata 
        uuid created_by FK
        timestamptz created_at 
    }
    wallets {
        uuid id PK
        uuid user_id FK
        numeric available_balance 
        numeric reserved_balance 
        numeric total_earned 
        numeric total_deposited 
        numeric total_spent 
        numeric total_withdrawn 
        timestamptz created_at 
        timestamptz updated_at 
    }
    withdrawal_requests {
        uuid id PK
        text request_code 
        uuid user_id FK
        uuid payment_method_id FK
        text destination_address 
        numeric amount_gross 
        numeric network_fee 
        numeric net_amount 
        numeric rejection_penalty 
        withdrawal_status status 
        text tx_hash 
        text rejection_reason 
        uuid hold_transaction_id FK
        uuid settlement_transaction_id FK
        uuid reviewed_by FK
        timestamptz reviewed_at 
        timestamptz created_at 
        timestamptz updated_at 
    }
```

## Foreign-key delete behaviour

| Child table | Column | Parent | ON DELETE |
|---|---|---|---|
| admin_activity_logs | admin_user_id | profiles | restrict |
| admin_role_permissions | permission_id | admin_permissions | cascade |
| admin_role_permissions | role_id | admin_roles | cascade |
| admin_user_roles | role_id | admin_roles | restrict |
| admin_user_roles | assigned_by | profiles | set null |
| admin_user_roles | user_id | profiles | restrict |
| announcement_reads | announcement_id | announcements | cascade |
| announcement_reads | user_id | profiles | cascade |
| announcements | created_by | profiles | set null |
| campaign_targeting | campaign_id | campaigns | restrict |
| campaigns | advertiser_id | profiles | restrict |
| campaigns | instruction_template_id | service_instruction_templates | restrict |
| campaigns | service_id | services | restrict |
| campaigns | charge_transaction_id | wallet_transactions | restrict |
| deposit_requests | quote_id | exchange_rate_quotes | restrict |
| deposit_requests | payment_method_id | payment_methods | restrict |
| deposit_requests | reviewed_by | profiles | set null |
| deposit_requests | user_id | profiles | restrict |
| deposit_requests | credit_transaction_id | wallet_transactions | restrict |
| exchange_rate_quotes | payment_method_id | payment_methods | restrict |
| exchange_rate_quotes | user_id | profiles | restrict |
| guides | category_id | guide_categories | restrict |
| guides | created_by | profiles | set null |
| network_account_evidence | recorded_by | profiles | set null |
| network_account_evidence | user_id | profiles | restrict |
| network_account_evidence | user_network_account_id | user_network_accounts | restrict |
| network_account_verification_attempts | request_id | network_account_verification_requests | restrict |
| network_account_verification_attempts | user_id | profiles | restrict |
| network_account_verification_requests | reviewed_by | profiles | set null |
| network_account_verification_requests | user_id | profiles | restrict |
| network_account_verification_requests | user_network_account_id | user_network_accounts | restrict |
| notifications | user_id | profiles | cascade |
| platform_rule_versions | rule_id | platform_rules | restrict |
| platform_rule_versions | created_by | profiles | set null |
| platform_rules | published_version_id | platform_rule_versions | restrict |
| pro_campaign_details | campaign_id | campaigns | restrict |
| pro_campaign_details | network_id | networks | restrict |
| profiles | id | auth.users | restrict |
| service_instruction_templates | created_by | profiles | set null |
| service_instruction_templates | service_id | services | restrict |
| services | network_id | networks | restrict |
| site_settings | updated_by | profiles | set null |
| support_messages | sender_id | profiles | restrict |
| support_messages | ticket_id | support_tickets | restrict |
| support_tickets | closed_by | profiles | set null |
| support_tickets | user_id | profiles | restrict |
| task_issue_reports | campaign_id | campaigns | restrict |
| task_issue_reports | reporter_id | profiles | restrict |
| task_issue_reports | reviewed_by | profiles | set null |
| task_reservations | campaign_id | campaigns | restrict |
| task_reservations | worker_id | profiles | restrict |
| task_reviews | reviewer_id | profiles | set null |
| task_reviews | submission_id | task_submissions | restrict |
| task_submissions | campaign_id | campaigns | restrict |
| task_submissions | worker_id | profiles | restrict |
| task_submissions | reservation_id | task_reservations | restrict |
| task_submissions | reward_transaction_id | wallet_transactions | restrict |
| user_achievements | achievement_id | achievement_definitions | restrict |
| user_achievements | user_id | profiles | cascade |
| user_network_accounts | network_id | networks | restrict |
| user_network_accounts | user_id | profiles | restrict |
| user_roles | user_id | profiles | cascade |
| wallet_transactions | created_by | profiles | set null |
| wallet_transactions | user_id | profiles | restrict |
| wallet_transactions | wallet_id | wallets | restrict |
| wallets | user_id | profiles | restrict |
| withdrawal_requests | payment_method_id | payment_methods | restrict |
| withdrawal_requests | reviewed_by | profiles | set null |
| withdrawal_requests | user_id | profiles | restrict |
| withdrawal_requests | hold_transaction_id | wallet_transactions | restrict |
| withdrawal_requests | settlement_transaction_id | wallet_transactions | restrict |

Financial and audit history uses `restrict`; only pure dependents (application roles, notifications, announcement reads, achievements, role-permission links) cascade.
