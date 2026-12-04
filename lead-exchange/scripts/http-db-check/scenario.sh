#!/bin/bash
# Usage: scenario.sh <app dir> <port> <label>. Runs the live-test sequence against a local build using the HTTP database path.
APP=$1; PORT=$2; LABEL=$3; CERT_DIR=${CERT_DIR:?set CERT_DIR}
P=${CHECK_DB_URL:?set CHECK_DB_URL}; B=http://localhost:$PORT/leads-exchange; O=http://localhost:$PORT
psql -q $P -c "DELETE FROM buyer_login_tokens; DELETE FROM buyer_users WHERE email <> 'repro@example.test'; UPDATE buyer_users SET session_version = 1, disabled_at = NULL, disabled_by = NULL; UPDATE buyers SET application_status='ACTIVE'; UPDATE admin_users SET session_version = 0; DELETE FROM buyer_login_tokens;" 
cd $APP; NETLIFY_DB_DRIVER=serverless NETLIFY_DB_URL=postgres://u:p@ep-repro.neon-repro.test/lx BUYER_SESSION_SECRET=repro-buyer-secret ADMIN_SESSION_SECRET=repro-admin-secret \
  NODE_EXTRA_CA_CERTS=$CERT_DIR/cert.pem NO_PROXY='*' no_proxy='*' HTTPS_PROXY= HTTP_PROXY= https_proxy= http_proxy= \
  nohup node_modules/.bin/next start -p $PORT > $CERT_DIR/next_$PORT.log 2>&1 &
for i in $(seq 1 60); do [ "$(curl -s -o /dev/null -w %{http_code} $B/api/buyer/me)" = 401 ] && break; sleep 0.5; done
tok() { T=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"); H=$(node -e "console.log(require('crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" $T); psql -q $P -c "INSERT INTO buyer_login_tokens (buyer_user_id, token_hash, expires_at) SELECT id, '$H', now()+interval '10 minutes' FROM buyer_users WHERE email = 'repro@example.test'"; echo $T; }
signin() { curl -s -D - -o /dev/null -X POST -H "origin: $O" -H 'content-type: application/json' -d "{\"token\":\"$1\"}" $B/api/buyer/sign-in/verify | grep -i set-cookie | sed -E 's/.*halo_buyer_session=([^;]*).*/\1/' | tr -d '\r'; }
me() { curl -s -o /dev/null -w '%{http_code}' -H "cookie: halo_buyer_session=$1" $B/api/buyer/$2; }
res() { printf "%-62s expect %s  got %s  %s\n" "$1" "$2" "$3" "$([ "$2" = "$3" ] && echo PASS || echo FAIL)"; }
echo "=== $LABEL"
C1=$(signin $(tok)); res "1 sign in, account loads" 200 $(me $C1 me)
res "  balance / leads / transactions load" "200200200" "$(me $C1 balance)$(me $C1 leads)$(me $C1 transactions)"
me $C1 me >/dev/null
curl -s -o /dev/null -X POST -H "origin: $O" -H "cookie: halo_buyer_session=$C1" $B/api/buyer/sign-out
res "2 after sign-out, old cookie refused (me)" 401 $(me $C1 me)
res "  ... and on balance / leads / transactions" "401401401" "$(me $C1 balance)$(me $C1 leads)$(me $C1 transactions)"
C2=$(signin $(tok)); res "3 a new sign-in works" 200 $(me $C2 me)
psql -q $P -c "UPDATE buyer_users SET disabled_at = now(), disabled_by = 'x', session_version = session_version + 1"
res "4 disable user: session refused" 401 $(me $C2 me)
psql -q $P -c "UPDATE buyer_users SET disabled_at = NULL, disabled_by = NULL"
res "5 re-enable user: old session stays dead" 401 $(me $C2 me)
C3=$(signin $(tok)); res "  fresh sign-in after re-enable works" 200 $(me $C3 me)
psql -q $P -c "UPDATE buyers SET application_status = 'SUSPENDED'"
res "6 suspend buyer: session refused" 401 $(me $C3 me)
psql -q $P -c "UPDATE buyers SET application_status = 'ACTIVE'"
res "7 reactivate buyer: old session stays dead" 401 $(me $C3 me)
NOW=$(date +%s); PL=$(node -e "console.log(Buffer.from(JSON.stringify({adminId:1,email:'owner@example.test',role:'owner',sessionVersion:0,issuedAt:$NOW,expiresAt:$NOW+3600})).toString('base64url'))")
AC="$PL.$(node -e "console.log(require('crypto').createHmac('sha256','repro-admin-secret').update(process.argv[1]).digest('base64url'))" $PL)"
am() { curl -s -o /dev/null -w '%{http_code}' -H "cookie: halo_admin_session=$AC" $B/api/admin/$1; }
res "8 admin session works (me, buyer-users)" "200200" "$(am me)$(am buyer-users)"
psql -q $P -c "INSERT INTO buyer_users (buyer_id,email,full_name,added_by) SELECT id,'fresh-$NOW@example.test','Fresh','x' FROM buyers"
res "9 admin list shows a record added a moment ago" yes "$(curl -s -H "cookie: halo_admin_session=$AC" $B/api/admin/buyer-users | grep -q fresh-$NOW && echo yes || echo no)"
curl -s -o /dev/null -X POST -H "cookie: halo_admin_session=$AC" $B/api/admin/logout
res "10 after admin logout, old admin cookie refused" 401 $(am me)
pkill -f "next start -p $PORT"; sleep 1
