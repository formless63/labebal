# Print automation

An administrator can route print requests to an open [station](./stations.md).
A rule chooses a board tile. The tile supplies the label, size and quantity.
Incoming rows choose a destination and never substitute text into the artwork.
Use the [dataset editor](./data.md) for variable label content.

## Set up a rule

1. Put a saved label on a board, set its size and choose 1–10 copies.
   Assign the board and printer in **Stations**. Open the station on the
   intended screen and check the label, stock and print settings.
2. In **Stations → Automation**, choose **New rule**. Pick a trigger and destination.
   For a dataset, select the column whose values uniquely identify records.
   Each key must be nonblank and stable across imports.
3. Add conditions such as *Category is Fragile* and *Weight is above 5*.
   All conditions on one route must match. The first matching route wins.
   Put an unconditional route last for a fallback. Without a fallback,
   unmatched rows generate no job. Text comparisons ignore case.
4. Choose **Preview** to check current matches and destinations. Preview
   does not queue jobs. **Save paused** stores the rule and cancels any
   waiting work for the previous version.
5. Choose **Preview and enable** to review the current inputs again.
   By default a station operator confirms each request using **Print request**
   or the matching tile. For unattended output, an administrator must select
   **Print without confirmation** on a network station and explicitly
   approve unattended printing. Paired browser printers always need confirmation.

Keep the station open and visible. A rule never bypasses the station's
connection, media and layout checks. Use a dedicated, access-controlled network
station for unattended work. Inputs from a connected source or API can cause
physical output while unattended printing is enabled.

## Trigger behavior

| Trigger | What creates one job |
| --- | --- |
| On demand | An administrator chooses **Run once** and confirms. |
| On a schedule | The first future run and each subsequent interval. The start is entered in local time. Intervals are elapsed minutes, including across daylight saving changes. |
| New or changed rows | Each new key or change to its saved values since the last successful scan. Reimporting identical values with different internal row IDs has no effect. |
| Low stock | A new low record or a quantity crossing from above to at or below the threshold. A further decrease does not retrigger until the count recovers above the threshold. |

Enabling takes a baseline of existing rows. It does not print a backlog.
Data rules compare snapshots of up to 5,000 rows. Changes made and reversed
between scans are invisible. Supply numeric counts for low-stock rules.
The normal worker checks about every 30 seconds after data sync. Embedded
hosts using their own scheduler should call `runJobs()` at that cadence.
A gap over five minutes skips missed runs and resets the data baseline.

A scan can create at most ten jobs per rule. All rules together can create
up to 30 jobs per rolling five minutes. Excessive scheduled bursts pause
the rule for review. Jobs expire after five minutes. A changed source row,
station assignment, label, board, printer or shared print setting can stop a
waiting job. Review changed inputs and re-enable the rule to accept them.

## Inspect and recover

**Recent jobs** shows the last 100 requests. Cancel a queued job there,
or pause the rule to cancel all waiting requests. A claimed print may
already be on its way. Check the actual output and **History** before
taking further action. A lost acknowledgement blocks further prints on
that station. Use **Stations → Resolve print** after checking the output.
Resolving does not send another copy. Do not blindly repeat a request.

A logical backup restore pauses automation and cancels waiting work,
including during a merge. Review the restored destinations and re-enable
rules individually. A restore cannot proceed during an unresolved print.

## Integration recipes

### Request a restock card from a stock update

Create a dataset with **SKU**, **Count** and **Area** columns. Set a
**Low stock** rule using SKU as the unique key and Count as the quantity.
For example, route Area matching *Receiving* to one tile and use another
station as the final fallback. Enable with operator confirmation first.

Use a dedicated API token from **Settings → Integrations → API access**. Set the shell
variables from your secret manager. The following request changes the
dataset and can create a real request when a matching rule is enabled.

```sh
curl --fail-with-body -X POST "$LABEBAL/api/v1/datasets/$DATASET/rows" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"mode":"upsert","key":"SKU","rows":[{"SKU":"A-17","Count":"2","Area":"Receiving"}]}'
```

For an external system that supplies artwork or label-specific values, use
`POST /api/v1/print-requests` and approve the request in **Settings → Inbox**. See
the [API reference](../API.md) for request formats and permissions.

### Reconcile output by webhook

Create an endpoint in **Settings → Integrations → Webhooks** and subscribe to `print`.
Validate the HMAC signature over the timestamp and original body bytes as
described in the [webhook reference](../API.md#webhooks-outgoing). Reject
old timestamps and deduplicate using `X-Labebal-Delivery`. Record the
delivery and result atomically before returning a successful response.

For station history, filter on `data.source` beginning with `station:`.
Read each item's label ID and confirmed quantity. Route uncertain output
to human review. A missing webhook is never a reason to resend a print.
