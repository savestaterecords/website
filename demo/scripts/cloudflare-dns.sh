#!/usr/bin/env zsh
# Moves savestate.fm DNS from Netlify DNS to Cloudflare, copying every record.
# Safe to re-run: existing zone and records are reused, nothing is deleted.
#   scripts/cloudflare-dns.sh
# Needs: jq, npx (netlify-cli), dig. Token: $CF_API_TOKEN, or it asks.
set -euo pipefail

DOMAIN=savestate.fm
if [[ -z ${CF_API_TOKEN:-} ]]; then read -rs "CF_API_TOKEN?Cloudflare API token: "; print; fi
for c in jq npx dig curl; do command -v $c >/dev/null || { print -u2 "missing $c (brew install $c)"; exit 1; }; done

cf() { # method path [json]
  local -a body=()
  [[ -n ${3:-} ]] && body=(--data "$3")
  curl -sS -X "$1" "https://api.cloudflare.com/client/v4$2" \
    -H "Authorization: Bearer $CF_API_TOKEN" -H "Content-Type: application/json" "${body[@]}"
}
ok() { # json -> exits on API error
  if [[ $(jq -r .success <<<"$1") != true ]]; then print -u2 "Cloudflare error: $(jq -c .errors <<<"$1")"; exit 1; fi
}

# --- token + account ---
print "token    checking…"
r=$(cf GET /user/tokens/verify); ok "$r"
# The token may not be allowed to list accounts; fall back to wrangler's login.
ACCOUNT=${CF_ACCOUNT_ID:-$(cf GET /accounts | jq -r '.result[0].id // empty')}
if [[ -z $ACCOUNT ]]; then
  print "account  asking wrangler (first run downloads it, ~1 min)…"
  npx -y wrangler whoami 2>/dev/null | grep -qE '[0-9a-f]{32}' || npx -y wrangler login
  ACCOUNT=$(npx -y wrangler whoami 2>/dev/null | grep -oE '[0-9a-f]{32}' | head -1)
fi
[[ -n $ACCOUNT ]] || { print -u2 "couldn't determine the Cloudflare account ID"; exit 1; }
print "account  $ACCOUNT"

# --- zone (create or reuse) ---
r=$(cf GET "/zones?name=$DOMAIN"); ok "$r"
ZONE=$(jq -r '.result[0].id // empty' <<<"$r")
if [[ -z $ZONE ]]; then
  r=$(cf POST /zones "$(jq -n --arg a "$ACCOUNT" --arg d "$DOMAIN" '{name:$d,account:{id:$a},type:"full"}')"); ok "$r"
  ZONE=$(jq -r .result.id <<<"$r")
  print "zone     created $ZONE"
else
  print "zone     exists  $ZONE"
fi
r=$(cf GET "/zones/$ZONE"); ok "$r"
NS=(${(f)"$(jq -r '.result.name_servers[]' <<<"$r")"})
STATUS=$(jq -r .result.status <<<"$r")

# --- records currently in Netlify DNS ---
print "netlify  reading DNS records (first run downloads netlify-cli, ~1 min)…"
npx -y netlify-cli status >/dev/null 2>&1 || npx -y netlify-cli login
NZONE=$(npx -y netlify-cli api getDnsZones 2>/dev/null | jq -r --arg d "$DOMAIN" '.[] | select(.name==$d) | .id')
[[ -n $NZONE ]] || { print -u2 "no Netlify DNS zone for $DOMAIN"; exit 1; }
NETLIFY=$(npx -y netlify-cli api getDnsRecords --data "{\"zone_id\":\"$NZONE\"}" 2>/dev/null)

# site_id -> <site>.netlify.app, for NETLIFY records whose value isn't already that
SITES='{}'
for sid in ${(f)"$(jq -r '.[] | select(.type=="NETLIFY") | .site_id // empty' <<<"$NETLIFY" | sort -u)"}; do
  dom=$(npx -y netlify-cli api getSite --data "{\"site_id\":\"$sid\"}" 2>/dev/null | jq -r .default_domain)
  SITES=$(jq -c --arg k "$sid" --arg v "$dom" '. + {($k): $v}' <<<"$SITES")
done

# Netlify-only record types become what Netlify documents for external DNS:
#   apex NETLIFY -> CNAME apex-loadbalancer.netlify.com (Cloudflare flattens it)
#   other NETLIFY -> CNAME <site>.netlify.app
# All Netlify-hosted names stay DNS-only (proxied:false) so Netlify keeps its certificates.
WANT=$(jq -c --arg d "$DOMAIN" --argjson sites "$SITES" '
  [ .[]
    | select(.type != "NETLIFYv6" and .type != "NS" and .type != "SOA")
    | .hostname as $h
    | (if .type == "NETLIFY" then
         {type:"CNAME", name:$h,
          content:(if $h == $d then "apex-loadbalancer.netlify.com"
                   elif (.value // "" | endswith(".netlify.app")) then .value
                   else $sites[.site_id] end),
          proxied:false}
       elif .type == "MX" then {type:"MX", name:$h, content:.value, priority:(.priority // 10)}
       elif .type == "A" or .type == "AAAA" or .type == "CNAME" then {type:.type, name:$h, content:.value, proxied:false}
       else {type:.type, name:$h, content:.value} end)
    + {ttl:1}
  ] | unique_by([.type,.name,.content])' <<<"$NETLIFY")

r=$(cf GET "/zones/$ZONE/dns_records?per_page=500"); ok "$r"
HAVE=$(jq -c '[.result[] | {type,name,content}]' <<<"$r")

print "\nrecords"
jq -c '.[]' <<<"$WANT" | while read -r rec; do
  key=$(jq -c '{type,name,content}' <<<"$rec")
  label=$(jq -r '"\(.type)\t\(.name)\t\(.content)"' <<<"$rec")
  if jq -e --argjson k "$key" 'any(.[]; . == $k)' <<<"$HAVE" >/dev/null; then
    print "  =  $label"
  else
    r=$(cf POST "/zones/$ZONE/dns_records" "$rec")
    if [[ $(jq -r .success <<<"$r") == true ]]; then
      print "  +  $label"
    elif jq -e 'any(.errors[]; .code == 81053 or .code == 81057 or .code == 81058)' <<<"$r" >/dev/null; then
      print "  =  $label"
    else
      print -u2 "  !  $label: $(jq -c .errors <<<"$r")"; exit 1
    fi
  fi
done

# --- check Cloudflare answers the same names ---
print "\nCloudflare ($NS[1]) answers:"
jq -r '.[] | "\(.type) \(.name)"' <<<"$WANT" | sort -u | while read -r t n; do
  q=$t; [[ $t == CNAME ]] && q=A   # apex CNAMEs are flattened to A answers
  ans=$(dig +short $q $n @$NS[1] | tr '\n' ' ')
  print "  ${${ans:+ok}:-MISSING}  $t $n -> $ans"
done

print "\nzone status: $STATUS"
if [[ $STATUS != active ]]; then
  print "Last step (Namecheap has no usable CLI): Domain List → $DOMAIN → Manage → Nameservers → Custom DNS:"
  print -l "  "${^NS}
fi
