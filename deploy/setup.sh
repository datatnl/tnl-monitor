#!/usr/bin/env bash
# One-off Google Cloud set-up for tnl-monitor. Run it in Cloud Shell, signed in as andrew@tellnolies.com.au,
# after connecting the GitHub repository to Cloud Build. It is safe to run again.
set -euo pipefail

PROJECT=tnl-mcp
REGION=australia-southeast1
OWNER=datatnl
REPO=tnl-monitor
ALERT_EMAIL=andrew@tellnolies.com.au
RUN_SA=tnl-monitor@$PROJECT.iam.gserviceaccount.com
BUILD_SA=tnl-monitor-build@$PROJECT.iam.gserviceaccount.com
BUCKET=$PROJECT-monitor-evidence

say() { printf '\n== %s\n' "$*"; }
have() { "$@" >/dev/null 2>&1; }

gcloud config set project "$PROJECT" --quiet

say "Turning on the Google services it uses"
gcloud services enable run.googleapis.com cloudscheduler.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com bigquery.googleapis.com monitoring.googleapis.com iam.googleapis.com

say "Creating two accounts: one that runs the checks, one that puts new versions live"
have gcloud iam service-accounts describe "$RUN_SA" || gcloud iam service-accounts create tnl-monitor --display-name="TNL monitor: runs the checks"
have gcloud iam service-accounts describe "$BUILD_SA" || gcloud iam service-accounts create tnl-monitor-build --display-name="TNL monitor: deploys new versions"
sleep 10

say "Creating somewhere to keep the program, the results and the screenshots"
have gcloud artifacts repositories describe tnl-monitor --location="$REGION" || gcloud artifacts repositories create tnl-monitor --repository-format=docker --location="$REGION"
have bq show "$PROJECT:monitor" || bq --location="$REGION" mk --dataset --description="Tracking and consent monitoring results" "$PROJECT:monitor"
have gcloud storage buckets describe "gs://$BUCKET" || gcloud storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention

say "Giving each account only the access it needs"
project_role() { gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$1" --role="$2" --condition=None --quiet >/dev/null; }
project_role "$RUN_SA" roles/bigquery.jobUser
bq query --use_legacy_sql=false --location="$REGION" "GRANT \`roles/bigquery.dataEditor\` ON SCHEMA \`$PROJECT.monitor\` TO \"serviceAccount:$RUN_SA\", \"serviceAccount:$BUILD_SA\"" >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$RUN_SA" --role=roles/storage.objectUser >/dev/null
project_role "$BUILD_SA" roles/logging.logWriter
project_role "$BUILD_SA" roles/bigquery.jobUser
gcloud artifacts repositories add-iam-policy-binding tnl-monitor --location="$REGION" --member="serviceAccount:$BUILD_SA" --role=roles/artifactregistry.writer >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$RUN_SA" --member="serviceAccount:$BUILD_SA" --role=roles/iam.serviceAccountUser >/dev/null

say "Creating the two jobs"
make_job() { # name, command, cpu, memory, time limit
  have gcloud run jobs describe "$1" --region="$REGION" && return
  gcloud run jobs create "$1" --region="$REGION" --image=us-docker.pkg.dev/cloudrun/container/job:latest \
    --service-account="$RUN_SA" --cpu="$3" --memory="$4" --task-timeout="$5" --max-retries=0 --args="$2" \
    --set-env-vars="CLIENT=icc,BQ_PROJECT=$PROJECT,BQ_DATASET=monitor,BQ_LOCATION=$REGION,EVIDENCE_BUCKET=$BUCKET,CONCURRENCY=4"
}
make_job tnl-monitor-check check 4 8Gi 2h
make_job tnl-monitor-watch watch 4 8Gi 2h
for job in tnl-monitor-check tnl-monitor-watch; do
  gcloud run jobs add-iam-policy-binding "$job" --region="$REGION" --member="serviceAccount:$RUN_SA" --role=roles/run.invoker >/dev/null
  # Only on these two jobs, so it can't touch anything else running in the project.
  gcloud run jobs add-iam-policy-binding "$job" --region="$REGION" --member="serviceAccount:$BUILD_SA" --role=roles/run.developer >/dev/null
done

say "Setting the timetable: a full check on Mondays at 5am, a look for changes every hour"
schedule() { # job, times
  have gcloud scheduler jobs describe "$1" --location="$REGION" && return
  gcloud scheduler jobs create http "$1" --location="$REGION" --schedule="$2" --time-zone=Australia/Sydney \
    --uri="https://run.googleapis.com/v2/projects/$PROJECT/locations/$REGION/jobs/$1:run" --http-method=POST --oauth-service-account-email="$RUN_SA"
}
schedule tnl-monitor-check "0 5 * * 1"
schedule tnl-monitor-watch "17 * * * *"

say "Linking GitHub, so each new version is tested and put live by itself"
if ! have gcloud builds triggers describe tnl-monitor; then
  gcloud builds triggers create github --name=tnl-monitor --repo-owner="$OWNER" --repo-name="$REPO" --branch-pattern='^main$' \
    --build-config=cloudbuild.yaml --service-account="projects/$PROJECT/serviceAccounts/$BUILD_SA" || {
    echo "Google Cloud can't see the GitHub repository yet. Connect $OWNER/$REPO at"
    echo "https://console.cloud.google.com/cloud-build/triggers;region=global/connect?project=$PROJECT and run this again."
    exit 1
  }
fi
TRIGGER=$(gcloud builds triggers describe tnl-monitor --format='value(id)')

say "Setting up emails to $ALERT_EMAIL if a check fails, stops running, or a new version fails its tests"
channel() { gcloud beta monitoring channels list --filter='displayName="TNL monitor alerts"' --format='value(name)' 2>/dev/null | head -1; }
CHANNEL=$(channel || true)
[ -n "$CHANNEL" ] || gcloud beta monitoring channels create --display-name="TNL monitor alerts" --type=email --channel-labels="email_address=$ALERT_EMAIL" >/dev/null || true
CHANNEL=$(channel || true)
T=$(mktemp -d)
cat > "$T/failed.json" <<'JSON'
{"displayName": "TNL monitor: a check failed", "combiner": "OR",
 "conditions": [{"displayName": "Failure in the log", "conditionMatchedLog": {"filter": "resource.type=\"cloud_run_job\" AND resource.labels.job_name=~\"^tnl-monitor\" AND (severity>=ERROR OR textPayload=~\"CHECK FAILED|WATCH PROBLEM\")"}}],
 "alertStrategy": {"notificationRateLimit": {"period": "21600s"}, "autoClose": "86400s"}}
JSON
cat > "$T/silent.json" <<'JSON'
{"displayName": "TNL monitor: nothing has run for 3 hours", "combiner": "OR",
 "conditions": [{"displayName": "No finished runs", "conditionAbsent": {"filter": "resource.type = \"cloud_run_job\" AND resource.labels.job_name = \"tnl-monitor-watch\" AND metric.type = \"run.googleapis.com/job/completed_execution_count\"", "duration": "10800s", "aggregations": [{"alignmentPeriod": "3600s", "perSeriesAligner": "ALIGN_SUM", "crossSeriesReducer": "REDUCE_SUM"}]}}]}
JSON
cat > "$T/build.json" <<JSON
{"displayName": "TNL monitor: a new version did not go live", "combiner": "OR",
 "conditions": [{"displayName": "Build failure in the log", "conditionMatchedLog": {"filter": "resource.type=\"build\" AND resource.labels.build_trigger_id=\"$TRIGGER\" AND textPayload:\"ERROR: build step\""}}],
 "alertStrategy": {"notificationRateLimit": {"period": "3600s"}, "autoClose": "86400s"}}
JSON
for file in failed silent build; do
  title=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["displayName"])' "$T/$file.json")
  [ -z "$(gcloud monitoring policies list --filter="displayName=\"$title\"" --format='value(name)')" ] || continue
  [ -n "$CHANNEL" ] && gcloud monitoring policies create --policy-from-file="$T/$file.json" --notification-channels="$CHANNEL" >/dev/null ||
    echo "NOTE: the email \"$title\" could not be set up."
done

gcloud builds triggers run tnl-monitor --branch=main >/dev/null

say "Done. The first version is building now, and the first ICC check starts by itself when it finishes."
