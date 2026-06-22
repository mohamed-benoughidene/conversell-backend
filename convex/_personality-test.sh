#!/usr/bin/env bash
set -euo pipefail

CONVEX_SITE="https://elated-oriole-641.eu-west-1.convex.site"
STORE_ID="bf6a77be-2f4b-4638-ab32-2c7f94a6e5f6"
PROJECT_DIR="/home/mohamed/lab/agenetic commerce"
cd "$PROJECT_DIR"

echo "=== PRODUCTS IN STORE ==="
npx convex run --inline-query "
const ps = await ctx.db.query('products').filter(q => q.eq(q.field('storeId'), '${STORE_ID}')).collect();
ps.map(p => p.name + ' | \$' + p.price + (p.onSale ? ' (SALE: \$' + p.salePrice + ')' : '') + ' | ' + (p.categories?.[0]?.name || '?'))
" --push 2>&1 | tail -1

echo ""
echo "=== 10 PERSONALITIES — MULTI-TURN CONVERSATIONS ==="
echo ""

conv() {
  local name="$1"
  local desc="$2"
  local sessionId="conv-$(date +%s)-${RANDOM}"
  
  echo "━━━ ${name} (${desc}) ━━━"
  
  # Create session
  npx convex run sessions:upsertSession \
    '{"sessionId":"'"${sessionId}"'","storeId":"'"${STORE_ID}"'","pageUrl":"/shop","referrer":"","userAgent":"personality-test"}' \
    --push > /dev/null 2>&1
  
  shift 2
  local turn=0
  local all_pass=true
  
  while [ $# -gt 0 ]; do
    local msg="$1"
    local kw="$2"
    shift 2
    turn=$((turn+1))
    
    sleep 1.5
    
    local resp=$(curl -s -i --max-time 25 \
      -X POST "${CONVEX_SITE}/api/chat" \
      -H "Content-Type: application/json" \
      -d "{\"sessionId\":\"${sessionId}\",\"message\":\"${msg}\",\"pageUrl\":\"/shop\"}" 2>/dev/null) || {
      echo "  [Turn ${turn}] ✗ curl failed"
      all_pass=false; continue
    }
    
    local code=$(echo "$resp" | head -1 | awk '{print $2}')
    local body=$(echo "$resp" | awk 'BEGIN{f=0} /^\r?$/{f=1; next} f{print}')
    local fu=$(echo "$resp" | grep -ia "^X-Follow-Up-Questions:" | sed 's/^[Xx]-[Ff]ollow-[Uu]p-[Qq]uestions: *//i' | head -1)
    
    local error=false
    echo "$body" | grep -qi "limit reached\|exhausted\|rate limit\|budget\|not configured\|sorry, I couldn" && error=true
    
    local matched=false
    IFS='|' read -ra kws <<< "$kw"
    for k in "${kws[@]}"; do
      echo "$body" | grep -qi "$k" && { matched=true; break; }
    done
    
    local preview="${body:0:150}"
    preview="${preview//$'\n'/ }"
    
    if [ "$code" = "200" ] && [ ${#body} -gt 20 ] && [ "$error" = false ] && [ "$matched" = true ]; then
      echo "  [Turn ${turn}] ✓ ${preview:0:100}"
    elif [ "$code" = "200" ] && [ ${#body} -gt 20 ] && [ "$error" = false ]; then
      echo "  [Turn ${turn}] ~ ${preview:0:100}"
      echo "            expected: ${kw//|/, }"
      all_pass=false
    else
      echo "  [Turn ${turn}] ✗ (${code}) ${preview:0:100}"
      all_pass=false
    fi
    
    [ -n "$fu" ] && echo "            → follow-ups: ${fu:0:80}"
  done
  
  if $all_pass; then echo "  ✓ ALL TURNS PASS"; else echo "  ✗ SOME TURNS FAILED"; fi
  echo ""
}

# ─── 1. Bargain Hunter ───
conv "Bargain Hunter" "wants deals, chases sale items" \
  "looking for deals was wondering if anything is on sale rn? trying to save money lol" "Lanyard|sale|7.99|cheap" \
  "oh nice the lanyard is on sale? what colors does it come in" "Lanyard|color|brand|Divi" \
  "cool and is there anything else under 15 bucks i could add" "under|15|price|tee|button"

# ─── 2. Brand Devotee ───
conv "Brand Devotee" "loves Divi Engine, wants merch" \
  "Hi i love Divi Engine stuff do you have any hoodies or merch for men? want to rep the brand" "hoodie|Divi Engine|men" \
  "awesome which hoodie do you recommend for everyday wear" "hoodie|recommend|zip|men" \
  "sounds good what colors does it come in" "color|black|blue|size"

# ─── 3. Gift Shopper ───
conv "Gift Shopper" "buying for a WordPress friend" \
  "hey need a gift for a friend who works with WordPress any ideas? budget around 20 bucks" "WordPress|Tee|hoodie|gift" \
  "hes a dev so something nerdy would be perfect lol" "WordPress|tee|developer|nerd" \
  "what about the WooCommerce one with the money print" "WooCommerce|Gimme|money|hoodie|tee"

# ─── 4. Technical Spec Seeker ───
conv "Technical Spec Seeker" "comparing running shoes" \
  "I need details on the running shoes - what is the difference between the ProStride Runner and TrailBlazer XT" "ProStride|TrailBlazer|running|difference" \
  "which one handles better on pavement vs trails?" "road|trail|pavement|ProStride|TrailBlazer" \
  "whats the price difference between them" "price|129|159|ProStride|TrailBlazer"

# ─── 5. Accessories Collector ───
conv "Accessories Collector" "wants all the cool extras" \
  "what accessories do you carry? looking at lanyards and bags and pins everything cool" "Lanyard|Buttons|String Bag|accessor" \
  "the string bags sound neat do they have big logos or small ones?" "String Bag|logo|big|small" \
  "and the brand buttons are those like pins for backpacks?" "Buttons|pin|brand|backpack"

# ─── 6. Undecided Browser ───
conv "Undecided Browser" "no clue what to buy, wants recs" \
  "idk what to get. just browsing. what do you recommend for someone who likes comfy clothes?" "recommend|comfortable|tee|hoodie" \
  "hmm not really into hoodies more of a tshirt person what tees do you have" "tee|shirt|cotton|men|women" \
  "oh the Divi Engine tee sounds cool is it good quality" "Divi Engine Tee|cotton|quality|comfortable"

# ─── 7. Female Shopper ───
conv "Female Shopper" "looking for women's clothing" \
  "hey do u have anything cute for women? like crop tops or hoodies?" "crop|women|hoodie" \
  "the crop tops sound fun is the 3-tone one available?" "crop|3-Tone|Divi Engine" \
  "and what about hoodies for women any zip up ones?" "zipper hoodie|women|zip"

# ─── 8. Price Conscious ───
conv "Price Conscious" "wants the cheapest stuff" \
  "whats the cheapest item you have? like under 10 bucks?" "7.99|cheapest|under|Lanyard" \
  "hmm 7.99 is ok anything else in that range?" "7.99|9.99|button|price" \
  "ok what about under 20 then what are my options" "under|20|tee|hoodie|price|dollar"

# ─── 9. Sports Enthusiast ───
conv "Sports Enthusiast" "serious runner needs shoes" \
  "I run marathons and need new shoes. what do you have for serious runners?" "ProStride|TrailBlazer|running|shoe" \
  "i mostly run on roads not trails so which is better for me" "road|pavement|ProStride|running" \
  "whats the price on the ProStride and does it come in different colors" "129|color|ProStride|black|white|blue"

# ─── 10. Bulk Shopper ───
conv "Bulk Shopper" "wants 20+ items for company event" \
  "do you offer bulk discounts? i wanna buy like 20 shirts and hoodies for my company event" "tee|hoodie|bulk|discount|event" \
  "we would want the WordPress tees and maybe some Divi Engine hoodies for the team" "WordPress|tee|Divi Engine|hoodie" \
  "can you mix mens and womens in a bulk order?" "men|women|both|order|bulk"

echo "=== DONE ==="
