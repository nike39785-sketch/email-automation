/**
 * Email queue + automation processing, shared by the long-running worker (scripts/worker.js)
 * and the serverless tick endpoint used on Vercel (app/api/worker/tick).
 */
const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const sanitizeHtml = require("sanitize-html");

/**
 * @param {{ pool: import("pg").Pool, workerId: string, concurrency: number }} options
 */
function createWorkerCore({ pool, workerId, concurrency }) {
  const transports = new Map();

  function getEncryptionKeys() {
    const dedicatedKey = process.env.ENCRYPTION_KEY?.trim();
    const keys = [];
    if (dedicatedKey) {
      if (!/^[a-f0-9]{64}$/i.test(dedicatedKey)) {
        throw new Error("ENCRYPTION_KEY must contain exactly 64 hexadecimal characters (32 bytes).");
      }
      keys.push(Buffer.from(dedicatedKey, "hex"));
    }
    const legacyKey = process.env.APP_ENCRYPTION_KEY?.trim();
    if (!keys.length && !legacyKey) throw new Error("ENCRYPTION_KEY must be configured.");
    if (legacyKey) {
      const legacy = /^[a-f0-9]{64}$/i.test(legacyKey)
        ? Buffer.from(legacyKey, "hex")
        : crypto.createHash("sha256").update(legacyKey).digest();
      if (!keys.some((key) => key.equals(legacy))) keys.push(legacy);
    }
    return keys;
  }

  function decryptSecret(value) {
    const parts = value.split(".");
    if (parts.length !== 3) throw new Error("Stored SMTP credential is invalid.");
    const [iv, tag, body] = parts.map((part) => Buffer.from(part, "base64"));
    for (const key of getEncryptionKeys()) {
      try {
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
      } catch {
        continue;
      }
    }
    throw new Error("Stored SMTP credential cannot be decrypted with configured server keys.");
  }

  function safeError(error) {
    const code = typeof error?.code === "string" ? error.code : "";
    const responseCode = Number.isInteger(error?.responseCode) ? error.responseCode : 0;
    const command = typeof error?.command === "string" ? error.command : "";
    return {
      code: code || "SMTP_ERROR",
      responseCode: responseCode || null,
      command: command.slice(0, 20) || null,
      detail: "SMTP delivery attempt failed; sensitive provider response was not stored.",
    };
  }

  function isUncertain(error) {
    return error?.command === "DATA" || ["ETIMEDOUT", "ECONNRESET", "ECONNECTION"].includes(error?.code);
  }

  function isPermanent(error) {
    return error?.responseCode >= 500 || ["EAUTH", "EENVELOPE", "EMESSAGE"].includes(error?.code);
  }

  function retryDelay(attempt) {
    const baseMs = Math.min(1000 * (2 ** Math.max(attempt - 1, 0)), 300000);
    return baseMs + Math.floor(Math.random() * Math.min(baseMs * 0.25, 10000));
  }

  function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    })[character]);
  }

  function htmlToText(value) {
    return value
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
      .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function render(value, variables, htmlMode = false) {
    return value.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (_match, key) => {
      const result = variables[key] ?? "";
      return htmlMode ? escapeHtml(String(result)) : String(result);
    });
  }

  async function getTransport(workspaceId) {
    const result = await pool.query(
      "select host, port, username, encrypted_password, sender_name, sender_email, reply_to_email, enabled from public.smtp_accounts where workspace_id = $1 and provider = 'brevo' limit 1",
      [workspaceId],
    );
    const account = result.rows[0];
    if (account && !account.enabled) throw new Error("Workspace SMTP account is disabled.");
    const host = account?.host || process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com";
    const port = Number(account?.port || process.env.BREVO_SMTP_PORT || 587);
    const user = account?.username || process.env.BREVO_SMTP_USER || "";
    const password = account ? decryptSecret(account.encrypted_password) : process.env.BREVO_SMTP_KEY || "";
    if (host !== "smtp-relay.brevo.com" || port !== 587) throw new Error("Workspace SMTP configuration does not use Brevo STARTTLS.");
    if (!user || !password) throw new Error("Brevo SMTP credentials are not configured.");

    const cacheKey = `${workspaceId}:${user}:${crypto.createHash("sha256").update(password).digest("hex")}`;
    if (!transports.has(cacheKey)) {
      const transport = nodemailer.createTransport({
        host,
        port,
        secure: false,
        requireTLS: true,
        auth: { user, pass: password },
        tls: { minVersion: "TLSv1.2" },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 30000,
      });
      await transport.verify();
      transports.set(cacheKey, { transport, account });
    }
    return transports.get(cacheKey);
  }

  async function claimJob() {
    const result = await pool.query(`
      with candidate as (
        select q.id
        from public.email_queue q
        join public.campaigns c on c.id = q.campaign_id
        where q.status in ('pending', 'retry')
          and q.available_at <= now()
          and c.status in ('queued', 'sending')
        order by q.available_at, q.created_at
        for update of q skip locked
        limit 1
      )
      update public.email_queue q
      set status = 'processing', locked_at = now(), locked_by = $1,
          attempt_count = attempt_count + 1
      from candidate
      where q.id = candidate.id
      returning q.id, q.workspace_id, q.campaign_id, q.campaign_recipient_id, q.attempt_count, q.max_attempts
    `, [workerId]);
    return result.rows[0] || null;
  }

  async function getJobContext(job) {
    const result = await pool.query(`
      select q.*, c.name as campaign_name, c.status as campaign_status,
        c.subject, c.html_body, c.text_body, c.sender_name, c.sender_email, c.reply_to_email,
        c.quick_send, c.requires_marketing_consent, c.transactional_reference,
        r.email, r.contact_id, r.status as recipient_status,
        ct.first_name, ct.last_name, ct.company, ct.custom_fields, ct.consent_status,
        ct.consent_source, ct.consent_at, ct.consent_withdrawn_at, ct.status as contact_status
      from public.email_queue q
      join public.campaigns c on c.id = q.campaign_id
      join public.campaign_recipients r on r.id = q.campaign_recipient_id
      left join public.contacts ct on ct.id = r.contact_id
      where q.id = $1
    `, [job.id]);
    return result.rows[0] || null;
  }

  async function reconcileCampaign(client, campaignId) {
    const pending = await client.query(
      "select 1 from public.email_queue where campaign_id=$1 and status in ('pending','retry','processing') limit 1",
      [campaignId],
    );
    if (pending.rowCount) return;
    await client.query(`
      update public.campaigns c set
        status = case
          when exists (
            select 1 from public.campaign_recipients r where r.campaign_id=c.id
              and r.status in ('accepted','delivered','opened','clicked')
          ) and exists (
            select 1 from public.campaign_recipients r where r.campaign_id=c.id
              and r.status in ('failed','bounced','blocked','complained','suppressed','cancelled','uncertain')
          ) then case when c.quick_send then 'partially_completed' else 'partially_sent' end
          when exists (
            select 1 from public.campaign_recipients r where r.campaign_id=c.id
              and r.status in ('accepted','delivered','opened','clicked')
          ) then case when c.quick_send then 'completed' else 'sent' end
          when not exists (
            select 1 from public.campaign_recipients r where r.campaign_id=c.id and r.status <> 'suppressed'
          ) then 'all_suppressed'
          else 'failed'
        end,
        completed_at=now(),updated_at=now()
      where c.id=$1 and c.status in ('queued','sending')
    `, [campaignId]);
  }

  async function recordAttempt(job, context, status, messageId, errorInfo) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const queueStatus = status === "accepted" ? "completed" : status;
      await client.query(`
        update public.email_queue
        set status = $2, locked_at = null, locked_by = null, last_error = $3, updated_at = now()
        where id = $1
      `, [job.id, queueStatus, errorInfo?.detail || null]);
      await client.query(`
        update public.campaign_recipients
        set status = $2, provider_message_id = coalesce($3, provider_message_id),
            error_message = $4, sent_at = case when $2 = 'accepted' then now() else sent_at end,
            updated_at = now()
        where id = $1
      `, [job.campaign_recipient_id, status, messageId, errorInfo?.detail || null]);
      await client.query(`
        insert into public.email_logs (
          workspace_id, campaign_id, campaign_recipient_id, recipient_email, subject,
          status, attempt_count, provider_message_id, safe_error, sent_at
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,case when $6 = 'accepted' then now() else null end)
      `, [job.workspace_id, job.campaign_id, job.campaign_recipient_id, context.email,
        context.subject, status, job.attempt_count, messageId, errorInfo ? JSON.stringify(errorInfo) : null]);
      if (status === "accepted") {
        await client.query(
          "insert into public.email_events(workspace_id,campaign_id,campaign_recipient_id,event_type,recipient_email,metadata) values($1,$2,$3,'accepted',$4,$5)",
          [job.workspace_id, job.campaign_id, job.campaign_recipient_id, context.email, { message_id: messageId }],
        );
        await client.query("update public.campaigns set sent_count = sent_count + 1, status = 'sending', started_at = coalesce(started_at, now()), updated_at = now() where id = $1", [job.campaign_id]);
      } else if (status === "failed") {
        await client.query("update public.campaigns set failed_count = failed_count + 1, updated_at = now() where id = $1", [job.campaign_id]);
      }
      await client.query("select public.finish_email_quota($1, $2)", [job.id, status === "accepted" || status === "uncertain"]);
      await reconcileCampaign(client, job.campaign_id);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  async function delayJob(job, errorInfo, status) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const details = await client.query(`
        select r.email, c.subject from public.campaign_recipients r
        join public.campaigns c on c.id = r.campaign_id where r.id = $1
      `, [job.campaign_recipient_id]);
      const recipientEmail = details.rows[0]?.email || "";
      const subject = details.rows[0]?.subject || "";
      if (status === "retry") {
        const delay = retryDelay(job.attempt_count);
        await client.query(`
          update public.email_queue set status = 'retry', available_at = now() + ($2 * interval '1 millisecond'),
            locked_at = null, locked_by = null, last_error = $3, updated_at = now() where id = $1
        `, [job.id, delay, errorInfo.detail]);
        await client.query("update public.campaign_recipients set status = 'queued', error_message = $2, updated_at = now() where id = $1", [job.campaign_recipient_id, errorInfo.detail]);
      } else {
        const queueStatus = status === "suppressed" ? "cancelled" : status;
        await client.query("update public.email_queue set status = $2, locked_at = null, locked_by = null, last_error = $3, updated_at = now() where id = $1",
          [job.id, queueStatus, errorInfo.detail]);
        await client.query("update public.campaign_recipients set status = $2, error_message = $3, updated_at = now() where id = $1",
          [job.campaign_recipient_id, status, errorInfo.detail]);
        if (status === "failed") await client.query("update public.campaigns set failed_count = failed_count + 1, updated_at = now() where id = $1", [job.campaign_id]);
      }
      await client.query(`
        insert into public.email_logs(workspace_id,campaign_id,campaign_recipient_id,recipient_email,subject,status,attempt_count,safe_error)
        values($1,$2,$3,$4,$5,$6,$7,$8)
      `, [job.workspace_id, job.campaign_id, job.campaign_recipient_id, recipientEmail, subject, status, job.attempt_count, JSON.stringify(errorInfo)]);
      await client.query("select public.finish_email_quota($1, $2)", [job.id, status === "uncertain"]);
      await reconcileCampaign(client, job.campaign_id);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  async function processJob(job) {
    const context = await getJobContext(job);
    if (!context) {
      await delayJob(job, { detail: "Queue job references could not be loaded." }, "failed");
      return;
    }
    if (context.campaign_status === "paused") {
      await pool.query("update public.email_queue set status='retry', available_at=now()+interval '30 seconds', locked_at=null, locked_by=null where id=$1", [job.id]);
      return;
    }
    if (["cancelled", "failed", "sent", "partially_sent"].includes(context.campaign_status)) {
      await delayJob(job, { detail: "Campaign is no longer eligible for delivery." }, "cancelled");
      return;
    }
    const activeContact = Boolean(context.contact_id && context.contact_status === "active");
    const hasMarketingConsent = activeContact
      && context.consent_status === "explicit"
      && Boolean(context.consent_source?.trim())
      && Boolean(context.consent_at)
      && !context.consent_withdrawn_at;
    const suppression = await pool.query(
      "select reason from public.suppression_list where workspace_id=$1 and lower(email)=lower($2) limit 1",
      [job.workspace_id, context.email],
    );
    if (suppression.rowCount) {
      await delayJob(job, { detail: `Recipient is suppressed (${suppression.rows[0].reason}).` }, "suppressed");
      return;
    }
    if (context.requires_marketing_consent && activeContact && !hasMarketingConsent) {
      await delayJob(job, { detail: "Active documented marketing consent is required." }, "suppressed");
      return;
    }
    if (!context.contact_id || !activeContact) {
      await delayJob(job, { detail: "Recipient is not an active saved workspace contact." }, "failed");
      return;
    }
    if (!context.requires_marketing_consent && !context.transactional_reference?.trim()) {
      await delayJob(job, { detail: "A transaction or service reference is required." }, "failed");
      return;
    }
    const quota = await pool.query("select public.reserve_email_quota($1,$2) as reserved", [job.workspace_id, job.id]);
    if (!quota.rows[0].reserved) {
      const limit = await pool.query("select pause_when_reached from public.email_limits where workspace_id=$1", [job.workspace_id]);
      await pool.query("update public.email_queue set status='retry', available_at=now()+interval '1 minute', locked_at=null, locked_by=null, last_error='Workspace sending limit reached' where id=$1", [job.id]);
      if (limit.rows[0]?.pause_when_reached) {
        await pool.query("update public.campaigns set status='paused', updated_at=now() where id=$1 and status in ('queued','sending')", [job.campaign_id]);
      }
      return;
    }

    let sendStarted = false;
    try {
      const { transport, account } = await getTransport(job.workspace_id);
      const senderEmail = context.sender_email || account?.sender_email || process.env.EMAIL_FROM_ADDRESS || process.env.SMTP_FROM_EMAIL;
      const configuredSender = account?.sender_email || process.env.EMAIL_FROM_ADDRESS || process.env.SMTP_FROM_EMAIL;
      if (!senderEmail || !configuredSender || senderEmail.toLowerCase() !== configuredSender.toLowerCase()) {
        throw new Error("Campaign sender address is not configured for this workspace.");
      }
      const variables = {
        first_name: context.first_name || "",
        last_name: context.last_name || "",
        email: context.email,
        company: context.company || "",
        ...(context.custom_fields && typeof context.custom_fields === "object" ? context.custom_fields : {}),
      };
      const htmlTemplate = sanitizeHtml(context.html_body || "");
      let html = sanitizeHtml(render(htmlTemplate, variables, true));
      let text = context.text_body?.trim() ? render(context.text_body, variables) : htmlToText(html);
      let unsubscribeHeaders = {};
      if (context.requires_marketing_consent) {
        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        await pool.query(
          "insert into public.unsubscribe_tokens(workspace_id,contact_id,email,token_hash) values($1,$2,$3,$4)",
          [job.workspace_id, context.contact_id, context.email, tokenHash],
        );
        const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
        const unsubscribeUrl = `${appUrl}/unsubscribe?token=${token}`;
        const oneClickUnsubscribeUrl = `${appUrl}/api/unsubscribe?token=${token}`;
        html = sanitizeHtml(`${html}<p style="font-size:12px;color:#666">To unsubscribe, <a href="${unsubscribeUrl}">click here</a>.</p>`);
        text = `${text}\n\nUnsubscribe: ${unsubscribeUrl}`;
        unsubscribeHeaders = {
          "List-Unsubscribe": `<${oneClickUnsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        };
      }
      const subject = render(context.subject || "", variables);
      const fromName = context.sender_name || account?.sender_name || process.env.EMAIL_FROM_NAME || "Qordic";
      sendStarted = true;
      const result = await transport.sendMail({
        from: { name: fromName, address: senderEmail },
        to: context.email,
        replyTo: context.reply_to_email || account?.reply_to_email || undefined,
        subject,
        html,
        text,
        headers: unsubscribeHeaders,
      });
      const responseId = typeof result.response === "string" ? result.response.match(/queued as\s+([^\s]+)/i)?.[1] : null;
      const messageId = responseId || result.messageId || null;
      await recordAttempt(job, context, "accepted", messageId, null);
    } catch (error) {
      const errorInfo = safeError(error);
      if (sendStarted && isUncertain(error)) {
        await delayJob(job, errorInfo, "uncertain");
      } else if (isPermanent(error) || job.attempt_count >= job.max_attempts) {
        await delayJob(job, errorInfo, "failed");
      } else {
        await delayJob(job, errorInfo, "retry");
      }
    }
  }

  async function processScheduledTasks() {
    const result = await pool.query(`
      with due as (
        select id from public.scheduled_tasks
        where status = 'scheduled' and run_at <= now() and task_type = 'campaign'
        order by run_at for update skip locked limit 25
      )
      update public.scheduled_tasks t set status='processing', locked_at=now(), updated_at=now()
      from due where t.id=due.id returning t.id, t.campaign_id
    `);
    for (const task of result.rows) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("update public.campaigns set status='queued', updated_at=now() where id=$1 and status='scheduled'", [task.campaign_id]);
        await client.query("update public.email_queue set available_at=now(), updated_at=now() where campaign_id=$1 and status='pending'", [task.campaign_id]);
        await client.query("update public.scheduled_tasks set status='completed', updated_at=now() where id=$1", [task.id]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        await pool.query("update public.scheduled_tasks set status='scheduled', locked_at=null, last_error='Scheduler could not enqueue campaign' where id=$1", [task.id]);
        process.stderr.write(`Scheduler task failed: ${task.id}\n`);
      } finally {
        client.release();
      }
    }
  }

  async function reconcileFinishedCampaigns() {
    const result = await pool.query(`
      select c.id from public.campaigns c
      where c.status in ('queued','sending')
        and not exists (
          select 1 from public.email_queue q
          where q.campaign_id=c.id and q.status in ('pending','retry','processing')
        )
    `);
    for (const campaign of result.rows) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await reconcileCampaign(client, campaign.id);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        process.stderr.write(`Campaign reconciliation failed (${campaign.id}).\n`);
      } finally {
        client.release();
      }
    }
  }

  async function recoverExpiredJobs() {
    const result = await pool.query(`
      with expired as (
        update public.email_queue
        set status='uncertain', locked_at=null, locked_by=null,
            last_error='Worker lock expired; delivery outcome is uncertain', updated_at=now()
        where status='processing' and locked_at < now() - interval '10 minutes'
        returning id, workspace_id, campaign_id, campaign_recipient_id, attempt_count
      )
      update public.campaign_recipients r
      set status='uncertain', error_message='Worker lock expired; delivery outcome is uncertain', updated_at=now()
      from expired e where r.id=e.campaign_recipient_id
      returning e.id, e.workspace_id, e.campaign_id, e.campaign_recipient_id, e.attempt_count
    `);
    for (const job of result.rows) {
      await pool.query("select public.finish_email_quota($1,true)", [job.id]);
      await pool.query(`
        insert into public.email_logs(workspace_id,campaign_id,campaign_recipient_id,recipient_email,status,attempt_count,safe_error)
        select $1,$2,$3,email,'uncertain',$4,'{\"detail\":\"Worker lock expired; delivery outcome is uncertain.\"}'::jsonb
        from public.campaign_recipients where id=$3
      `, [job.workspace_id, job.campaign_id, job.campaign_recipient_id, job.attempt_count]);
    }
  }

  let lastEnrollmentAt = 0;

  // Starts "group joined" workflows for group members who have not started them yet.
  async function enrollGroupWorkflows() {
    if (Date.now() - lastEnrollmentAt < 15000) return;
    lastEnrollmentAt = Date.now();
    await pool.query(`
      with wf as materialized (
        select w.id, w.workspace_id,
          (w.trigger_config->>'group_id')::uuid as group_id,
          coalesce((w.trigger_config->>'include_existing')::boolean, false) as include_existing,
          coalesce(nullif(w.trigger_config->>'enroll_after','')::timestamptz, w.created_at) as enroll_after
        from public.automation_workflows w
        where w.status='active' and w.trigger_type='group_joined'
          and w.trigger_config->>'group_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and (nullif(w.trigger_config->>'start_at','') is null or (w.trigger_config->>'start_at')::timestamptz <= now())
      )
      insert into public.automation_executions(workspace_id, workflow_id, contact_id, trigger_key, status, context)
      select wf.workspace_id, wf.id, m.contact_id, 'group:' || wf.group_id::text, 'pending',
        jsonb_build_object('trigger_event', 'group_joined', 'group_id', wf.group_id)
      from wf
      join public.contact_group_members m on m.workspace_id=wf.workspace_id and m.group_id=wf.group_id
      join public.contacts c on c.id=m.contact_id and c.deleted_at is null and c.status='active'
      where (wf.include_existing or m.created_at >= wf.enroll_after)
        and not exists (
          select 1 from public.automation_executions e
          where e.workflow_id=wf.id and e.contact_id=m.contact_id and e.trigger_key='group:' || wf.group_id::text
        )
      on conflict (workflow_id, trigger_key, contact_id) do nothing
    `);
  }

  async function claimAutomationExecutions(limit) {
    const result = await pool.query(`
      with candidate as (
        select e.id from public.automation_executions e
        join public.automation_workflows w on w.id=e.workflow_id
        where e.status in ('pending','waiting') and e.available_at <= now() and w.status='active'
        order by e.available_at, e.created_at
        for update of e skip locked limit $1
      )
      update public.automation_executions e
      set status='running', started_at=coalesce(started_at,now()), updated_at=now()
      from candidate where e.id=candidate.id
      returning e.id,e.workspace_id,e.workflow_id,e.contact_id,e.current_step,e.context
    `, [limit]);
    return result.rows;
  }

  async function processAutomationExecution(execution) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const executionResult = await client.query(
        "select * from public.automation_executions where id=$1 for update",
        [execution.id],
      );
      const current = executionResult.rows[0];
      if (!current || current.status !== "running") {
        await client.query("rollback");
        return;
      }
      const workflowResult = await client.query(
        "select name,status from public.automation_workflows where id=$1 and workspace_id=$2",
        [current.workflow_id, current.workspace_id],
      );
      const workflow = workflowResult.rows[0];
      if (!workflow || workflow.status !== "active") {
        await client.query("update public.automation_executions set status='waiting',available_at=now()+interval '1 minute',updated_at=now() where id=$1", [current.id]);
        await client.query("commit");
        return;
      }
      const contactResult = await client.query(
        "select id,email,first_name,last_name,company,consent_status,consent_source,consent_at,consent_withdrawn_at,status,custom_fields from public.contacts where id=$1 and workspace_id=$2 and deleted_at is null",
        [current.contact_id, current.workspace_id],
      );
      const contact = contactResult.rows[0];
      if (!contact || contact.consent_status !== "explicit" || !contact.consent_source?.trim()
        || !contact.consent_at || contact.consent_withdrawn_at || contact.status !== "active") {
        await client.query("update public.automation_executions set status='stopped',completed_at=now(),last_error='Contact is not eligible for marketing automation',updated_at=now() where id=$1", [current.id]);
        await client.query("commit");
        return;
      }
      const suppression = await client.query(
        "select 1 from public.suppression_list where workspace_id=$1 and lower(email)=lower($2) limit 1",
        [current.workspace_id, contact.email],
      );
      if (suppression.rowCount) {
        await client.query("update public.automation_executions set status='stopped',completed_at=now(),last_error='Contact is suppressed',updated_at=now() where id=$1", [current.id]);
        await client.query("commit");
        return;
      }
      const stepResult = await client.query(
        "select step_order,step_type,config from public.automation_steps where workflow_id=$1 order by step_order",
        [current.workflow_id],
      );
      const step = stepResult.rows[current.current_step];
      if (!step) {
        await client.query("update public.automation_executions set status='completed',completed_at=now(),updated_at=now() where id=$1", [current.id]);
        await client.query("commit");
        return;
      }

      const config = step.config || {};
      const context = current.context || {};
      if (step.step_type === "wait") {
        const delaySeconds = Number(config.delay_seconds);
        if (!Number.isFinite(delaySeconds) || delaySeconds < 1 || delaySeconds > 2592000) {
          throw new Error("Wait step must use a delay between one second and thirty days.");
        }
        await client.query(`
          update public.automation_executions set current_step=current_step+1,
            status='waiting',available_at=now()+($2::double precision * interval '1 second'),updated_at=now()
          where id=$1
        `, [current.id, delaySeconds]);
      } else if (step.step_type === "condition") {
        let matched = false;
        const recipientId = context.last_recipient_id || context.campaign_recipient_id;
        if (["opened", "not_opened", "clicked", "not_clicked"].includes(config.check)) {
          if (recipientId) {
            // A click also proves the email was opened (opens are missed when images are blocked).
            const eventTypes = config.check.endsWith("clicked") ? ["clicked"] : ["opened", "clicked"];
            const eventResult = await client.query(
              "select 1 from public.email_events where campaign_recipient_id=$1 and event_type = any($2::text[]) limit 1",
              [recipientId, eventTypes],
            );
            const happened = eventResult.rowCount > 0;
            matched = config.check.startsWith("not_") ? !happened : happened;
          } else {
            matched = config.check.startsWith("not_");
          }
        } else if (config.condition === "not_clicked_since_trigger" && context.campaign_recipient_id) {
          const clickResult = await client.query(
            "select 1 from public.email_events where campaign_recipient_id=$1 and event_type='clicked' limit 1",
            [context.campaign_recipient_id],
          );
          matched = clickResult.rowCount === 0;
        } else if (config.condition === "event_is") {
          matched = context.trigger_event === config.event_type;
        }
        const skipTo = Number(config.skip_to);
        if (matched) {
          await client.query("update public.automation_executions set current_step=current_step+1,status='pending',available_at=now(),updated_at=now() where id=$1", [current.id]);
        } else if (config.otherwise === "skip_to" && Number.isInteger(skipTo) && skipTo > current.current_step) {
          await client.query("update public.automation_executions set current_step=$2,status='pending',available_at=now(),updated_at=now() where id=$1", [current.id, skipTo]);
        } else {
          await client.query("update public.automation_executions set status='stopped',completed_at=now(),last_error=null,updated_at=now() where id=$1", [current.id]);
        }
      } else if (step.step_type === "stop") {
        await client.query("update public.automation_executions set status='completed',completed_at=now(),updated_at=now() where id=$1", [current.id]);
      } else if (step.step_type === "add_tag") {
        const tag = typeof config.tag === "string" ? config.tag.trim().slice(0, 60) : "";
        if (!tag) throw new Error("Tag step requires a tag value.");
        await client.query(
          "update public.contacts set tags=array_append(tags,$3),updated_at=now() where id=$1 and workspace_id=$2 and not ($3=any(tags))",
          [contact.id, current.workspace_id, tag],
        );
        await client.query("update public.automation_executions set current_step=current_step+1,status='pending',available_at=now(),updated_at=now() where id=$1", [current.id]);
      } else if (step.step_type === "add_to_group" || step.step_type === "remove_from_group") {
        const groupResult = await client.query(
          "select id from public.contact_groups where id=$1 and workspace_id=$2",
          [config.group_id, current.workspace_id],
        );
        if (!groupResult.rowCount) throw new Error("Group used by this automation no longer exists.");
        if (step.step_type === "add_to_group") {
          await client.query(
            "insert into public.contact_group_members(workspace_id,group_id,contact_id) values($1,$2,$3) on conflict do nothing",
            [current.workspace_id, config.group_id, contact.id],
          );
        } else {
          await client.query(
            "delete from public.contact_group_members where workspace_id=$1 and group_id=$2 and contact_id=$3",
            [current.workspace_id, config.group_id, contact.id],
          );
        }
        await client.query("update public.automation_executions set current_step=current_step+1,status='pending',available_at=now(),updated_at=now() where id=$1", [current.id]);
      } else if (step.step_type === "update_contact") {
        const contactStatus = config.status;
        if (!["active", "archived"].includes(contactStatus)) throw new Error("Contact update step supports only active or archived status.");
        await client.query("update public.contacts set status=$3,updated_at=now() where id=$1 and workspace_id=$2", [contact.id, current.workspace_id, contactStatus]);
        await client.query("update public.automation_executions set current_step=current_step+1,status='pending',available_at=now(),updated_at=now() where id=$1", [current.id]);
      } else if (step.step_type === "send_email") {
        const templateResult = await client.query(
          "select id,name,subject,html_body,text_body from public.email_templates where id=$1 and workspace_id=$2 and active=true and deleted_at is null",
          [config.template_id, current.workspace_id],
        );
        const template = templateResult.rows[0];
        if (!template) throw new Error("Follow-up template is unavailable.");
        const campaignResult = await client.query(`
          insert into public.campaigns(workspace_id,name,description,category,status,template_id,subject,html_body,text_body,timezone,recipient_count)
          values($1,$2,'Automation email','Automation','queued',$3,$4,$5,$6,'UTC',1) returning id
        `, [current.workspace_id, `${workflow.name} · step ${current.current_step + 1}`, template.id, template.subject, template.html_body, template.text_body]);
        const campaignId = campaignResult.rows[0].id;
        const recipientResult = await client.query(`
          insert into public.campaign_recipients(workspace_id,campaign_id,contact_id,email,status)
          values($1,$2,$3,$4,'queued') returning id
        `, [current.workspace_id, campaignId, contact.id, contact.email]);
        const recipientId = recipientResult.rows[0].id;
        await client.query(`
          insert into public.email_queue(workspace_id,campaign_id,campaign_recipient_id,idempotency_key)
          values($1,$2,$3,$4)
        `, [current.workspace_id, campaignId, recipientId, `${campaignId}:${recipientId}`]);
        await client.query(`
          update public.automation_executions set current_step=current_step+1,status='pending',available_at=now(),
            context=coalesce(context,'{}'::jsonb) || jsonb_build_object('last_recipient_id', $2::text),updated_at=now()
          where id=$1
        `, [current.id, recipientId]);
      } else {
        throw new Error("Unsupported automation step.");
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      const errorInfo = safeError(error);
      await pool.query(
        "update public.automation_executions set status='failed',last_error=$2,completed_at=now(),updated_at=now() where id=$1",
        [execution.id, errorInfo.detail],
      );
      process.stderr.write(`Automation execution ${execution.id} failed (${errorInfo.code}).\n`);
    } finally {
      client.release();
    }
  }

  /** One round: scheduled campaigns, recovery, automations, then one batch of queued emails. */
  async function tick() {
    await processScheduledTasks();
    await recoverExpiredJobs();
    await reconcileFinishedCampaigns();
    await enrollGroupWorkflows().catch((error) => {
      // Never let automation enrollment block normal email delivery.
      process.stderr.write(`Group automation enrollment failed (${safeError(error).code}).\n`);
    });
    const executions = await claimAutomationExecutions(25);
    for (let index = 0; index < executions.length; index += concurrency) {
      await Promise.all(executions.slice(index, index + concurrency).map((execution) => processAutomationExecution(execution)));
    }
    const jobs = (await Promise.all(Array.from({ length: concurrency }, () => claimJob()))).filter(Boolean);
    await Promise.all(jobs.map((job) => processJob(job).catch((error) => {
      process.stderr.write(`Queue job ${job.id} failed unexpectedly (${safeError(error).code}).\n`);
    })));
    return { executions: executions.length, jobs: jobs.length };
  }

  async function closeTransports() {
    await Promise.all(Array.from(transports.values(), ({ transport }) => new Promise((resolve) => transport.close(resolve))));
    transports.clear();
  }

  return { tick, closeTransports, safeError };
}

module.exports = { createWorkerCore };
