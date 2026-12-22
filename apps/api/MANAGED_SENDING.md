# Managed sending operations

Only operators with production shell and database access can approve managed sending. The operator script runs inside the built API service. Keep operator access separate from customer accounts. The operator identifier is an audit label. Shell access control and its logs establish who actually ran the command.

## Prepare a dedicated account

- Use a dedicated SES production account and a region with [tenant management](https://docs.aws.amazon.com/ses/latest/dg/tenants.html). Keep transactional mail for subscriber.dev separate. Check the available account sending limits before approving a workspace.
- Create a dedicated standard SNS topic in that account and region. Allow SES to publish only from that account and its managed configuration sets. Subscribe the HTTPS URL `https://api.subscriber.dev/managed-feedback` after the new API is live. Leave raw delivery off. Verify that SNS confirms the subscription and monitor failed notifications. The handler checks the configured topic and SNS signature.
- For feedback alone, set `MANAGED_SES_TOPIC_ARN` in the API environment. Deploy before subscribing SNS. The API validates the topic and SNS signatures without AWS credentials. Sending, provisioning and cleanup remain disabled.
- For live sending, also set `MANAGED_SES_ACCESS_KEY_ID` and `MANAGED_SES_SECRET_ACCESS_KEY` as server-only secrets. The topic determines the account and region. Grant access to create and inspect SES email identities, set custom MAIL FROM, tag resources, create tenants and resource associations, create configuration sets and event destinations, read their event destinations, and send on managed identities. For cleanup grant GetTenant, GetConfigurationSet, DeleteTenantResourceAssociation, DeleteTenant, DeleteConfigurationSet and DeleteEmailIdentity in the dedicated account. Keep account administration separate.
- Set `MANAGED_SES_RATE` to the workspace delivery rate per second (default 5). Allow for concurrent workspaces when sizing the account quota. Check HTTPS public URLs and the existing unsubscribe secret. The API blocks managed workflow delivery without secure unsubscribe links.
- Apply the additive migration and roll out all API instances and workers before granting access. Use a controlled test workspace and domain first. Verify DKIM, SPF and DMARC alignment in a received message, a test bounce, suppression and SNS processing before customer onboarding. Never test complaints with a real recipient.

## Approve a customer

Confirm the requester owns the workspace and domain. Review the business, permission source, historical bounces, complaints, mailing frequency and largest planned send. Decline purchased lists and unsolicited outreach. Record approval, pricing, account limits and the customer's billing agreement in the support ticket. Configure the agreed Stripe add-on manually. The commands below do not bill anyone.

Use public IDs. Set MANAGED_OPERATOR to your operator identity and ticket reference in your shell. The enable command takes workspace, environment, exact domain and monthly email limit. Use the same allowance for additional environments.

```sh
export MANAGED_OPERATOR="operator-ticket"
node dist/managed-admin.js enable "$WORKSPACE" "$ENVIRONMENT" mail.example.com 20000
node dist/managed-admin.js usage "$WORKSPACE"
node dist/managed-admin.js set-limit "$WORKSPACE" 25000
node dist/managed-admin.js suspend "$WORKSPACE"
node dist/managed-admin.js resume "$WORKSPACE"
```

A workspace admin configures the sender and DNS under Settings → Integrations. Wait for the identity to verify. The service provisions a tenant and configuration set per environment grant and checks for both bounce and complaint events. A domain can belong to only one environment. Existing identities with an unrelated grant tag cannot be adopted.

## Incident handling

- Review the workspace after its first campaign. Monitor SES reputation and SNS delivery failures. One complaint or at least five hard bounces reaching 5% of the last 24 hours of delivery attempts pauses the workspace. These are conservative initial product settings. A suspension blocks new reservations. Provider requests already in flight can complete.
- Investigate complaints and the source of consent before resuming. Resuming retains address suppression, delivery history and monthly usage. Use `usage` to check the pause reason. Uncertain sends retain their reservation. Reconcile them with provider logs before considering another send.
- For a domain change, suspend the workspace first, stop scheduled sends, check outstanding jobs and confirm the old route can be removed. Run `node dist/managed-admin.js release "$WORKSPACE" "$ENVIRONMENT"`. This removes the local grant, blocks use of its credentials and allows connecting another provider. Ask the customer to retire the old DNS records after feedback has drained. Enable the new domain, then resume the workspace so an admin can configure it. Cancel or adjust the Stripe add-on separately when service ends.

## Verification and cleanup

- Pending and failed checks retry after ten minutes. Active domains are checked every six hours. A transient outage preserves a successful check for at most 48 hours from verification. Confirmed invalid records stop new sends immediately.
- Release and workspace deletion enqueue durable cleanup in the same transaction. After ten minutes the API removes the tagged tenant associations, tenant, configuration set and identity. Keep the original account and region configured while work is pending. Monitor managed_cleanup for incomplete rows with lastError and check the API logs for the job public ID. Resolve IAM errors and investigate unexpected tags. Failures retry with backoff. Reapproval for that domain waits for cleanup.
