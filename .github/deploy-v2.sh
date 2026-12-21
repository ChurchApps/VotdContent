#!/usr/bin/env bash
set -euo pipefail

# Resolve the destination from the live alias. Stop on ambiguous or routed origins.
target=$(aws cloudfront list-distributions --output json | jq -er '
  [.DistributionList.Items[]? | select(.Enabled and any(.Aliases.Items[]?; . == "votd.org"))]
  | if length != 1 then error("Expected one enabled votd.org distribution") else .[0] end
  | . as $dist
  | if .Origins.Quantity != 1 or .CacheBehaviors.Quantity != 0
    then error("Review the CloudFront origin routing before deploying") else .Origins.Items[0] end
  | select(.Id == $dist.DefaultCacheBehavior.TargetOriginId and (.OriginPath // "") == "")
  | .DomainName
  | capture("^(?<bucket>[a-z0-9][a-z0-9.-]+)\\.s3([.-]website)?([.-][a-z0-9-]+)?\\.amazonaws\\.com$")
  | [$dist.Id, .bucket] | @tsv
') || { echo "Cannot identify a single S3 root for votd.org" >&2; exit 1; }
read -r distribution bucket <<< "$target"
region=$(aws s3api get-bucket-location --bucket "$bucket" --query LocationConstraint --output text)
case "$region" in
  None|null) region=us-east-1 ;;
  EU) region=eu-west-1 ;;
esac

sync=(aws s3 sync v2/ "s3://$bucket/v2/" --region "$region" --no-follow-symlinks --no-progress)
if [[ ${DRY_RUN:-true} != false ]]; then
  "${sync[@]}" --dryrun
  exit 0
fi

"${sync[@]}"
id=$(aws cloudfront create-invalidation --distribution-id "$distribution" --paths '/v2/*' --query Invalidation.Id --output text)
aws cloudfront wait invalidation-completed --distribution-id "$distribution" --id "$id"
for path in v2/data.json v2/images/1/hd.webp v2/verses/es/vbl.json; do
  echo "Checking https://votd.org/$path"
  curl --fail --silent --show-error --retry 3 --max-time 30 "https://votd.org/$path" | cmp "$path" -
done
