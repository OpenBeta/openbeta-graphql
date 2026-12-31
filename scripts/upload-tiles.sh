#!/bin/bash
# 1.  Generate pmtiles tiles from geojson exports
# 2.  Upload to S3-compatible storage
# See also https://github.com/felt/tippecanoe

set -euo pipefail

SCRIPT_DIR=$( cd -- "$( dirname -- "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )

set -a
if [[ -f "${SCRIPT_DIR}/../.env" ]]; then
  . "${SCRIPT_DIR}/../.env"
fi
if [[ -f "${SCRIPT_DIR}/../.env.local" ]]; then
  . "${SCRIPT_DIR}/../.env.local"
fi
set +a

: "${MAPTILES_WORKING_DIR:?MAPTILES_WORKING_DIR must be set}"

for command_name in tippecanoe rclone; do
  if ! command -v "${command_name}" >/dev/null 2>&1; then
    echo "Error: required command '${command_name}' is not installed." >&2
    exit 127
  fi
done

# Define Cloudflare-R2 backend for rclone
S3_DEST=':s3,provider=Cloudflare,no_check_bucket=true,env_auth=true,acl=private:maptiles'

echo "------ Generating crags tiles file ------"
# The export decides which zooms each area is in, so tippecanoe shouldn't thin them out at low zooms.
tippecanoe --force -o "${MAPTILES_WORKING_DIR}/crags.pmtiles" \
  -l crags -n "Crags" \
  --drop-rate=1 --order-descending-by=totalClimbs \
  --coalesce-densest-as-needed \
  -z11 "${MAPTILES_WORKING_DIR}"/crags.*.geojson

echo "**Uploading to remote storage"
rclone copy "${MAPTILES_WORKING_DIR}/crags.pmtiles" "${S3_DEST}"

echo "------ Generating crag group tiles file ------"
tippecanoe --force -o "${MAPTILES_WORKING_DIR}/areas.pmtiles" \
  -l areas -n "Areas" \
  --drop-densest-as-needed \
  -z8 "${MAPTILES_WORKING_DIR}/areas.geojson"

echo "**Uploading to remote storage"
rclone copy "${MAPTILES_WORKING_DIR}/areas.pmtiles" "${S3_DEST}"

exit $?
