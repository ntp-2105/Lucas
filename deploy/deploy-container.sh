#!/usr/bin/env bash
set -euo pipefail
umask 077
project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="$project_dir/deploy/.env.local"
[[ -f "$env_file" ]] || { printf 'Missing configuration: %s\n' "$env_file" >&2; exit 1; }
# Reset deployment settings so inherited environment values are never used.
AZURE_RESOURCE_GROUP=rg-optibot-test
AZURE_LOCATION=malaysiawest
GEMINI_API_KEY=
GEMINI_FILE_SEARCH_STORE=
CRON_EXPRESSION='0 23 * * *'
set -a
# Accept Windows CRLF line endings in this local Bash-compatible config file.
source <(sed 's/\r$//' "$env_file")
set +a
resource_group="${AZURE_RESOURCE_GROUP:?Set AZURE_RESOURCE_GROUP in deploy/.env.local}"
location="${AZURE_LOCATION:?Set AZURE_LOCATION in deploy/.env.local}"
[[ -n "$GEMINI_API_KEY" ]] || { printf 'Set GEMINI_API_KEY in deploy/.env.local.\n' >&2; exit 1; }
command -v az >/dev/null
if [[ -x "$project_dir/.venv/bin/python" ]]; then
    python_bin="$project_dir/.venv/bin/python"
elif [[ -f "$project_dir/.venv/Scripts/python.exe" ]]; then
    python_bin="$project_dir/.venv/Scripts/python.exe"
else
    python_bin="$(command -v python3)"
fi
"$python_bin" --version >/dev/null
command -v docker >/dev/null
docker info >/dev/null
az account show --output none
temp_dir="$(mktemp -d)"
trap 'rm -rf -- "$temp_dir"' EXIT
export DOCKER_CONFIG="$temp_dir/docker"
mkdir -p "$DOCKER_CONFIG"
export OPTIBOT_IMAGE_TAG="$(date -u +%Y%m%d%H%M%S)"
# Generate parameters for a fresh deployment.
"$python_bin" - "$temp_dir" <<'PY'
import json, os, sys
from pathlib import Path
root = Path(sys.argv[1])
params = dict(createJob=True, location=os.environ['AZURE_LOCATION'], geminiApiKey=os.environ['GEMINI_API_KEY'],
    reuseExistingKey=False,
    geminiStore=os.environ.get('GEMINI_FILE_SEARCH_STORE', ''),
    triggerType='Schedule', imageTag=os.environ['OPTIBOT_IMAGE_TAG'],
    cronExpression=os.environ.get('CRON_EXPRESSION', '0 23 * * *'))
(root / 'parameters.json').write_text(json.dumps({'parameters': {k: {'value': v} for k,v in params.items()}}))
PY
for provider in Microsoft.App Microsoft.Insights Microsoft.OperationalInsights Microsoft.Storage Microsoft.ContainerRegistry Microsoft.ManagedIdentity; do
    az provider register --namespace "$provider" --wait --output none
done
if [[ "$(az group exists --name "$resource_group" --output tsv)" != true ]]; then
    az group create --name "$resource_group" --location "$location" --output none
fi
registry="$(az deployment group create --resource-group "$resource_group" \
    --name optibot-infra --template-file "$project_dir/deploy/container-apps.bicep" \
    --parameters createJob=false location="$location" --query properties.outputs.registryName.value --output tsv)"
server="$(az acr show -n "$registry" --query loginServer -o tsv)"
image="optibot:$OPTIBOT_IMAGE_TAG"
az acr login -n "$registry" --expose-token --query accessToken -o tsv |
    docker login "$server" --username 00000000-0000-0000-0000-000000000000 --password-stdin
docker build --platform linux/amd64 -t "$server/$image" -f "$project_dir/Dockerfile" "$project_dir"
docker push "$server/$image"
az acr repository show -n "$registry" --image "$image" --output none
az deployment group create --resource-group "$resource_group" --name optibot-job \
    --template-file "$project_dir/deploy/container-apps.bicep" \
    --parameters "@$temp_dir/parameters.json" --output none
printf 'Deployed optibot-ingestion in %s using %s/%s.\n' "$resource_group" "$server" "$image"
