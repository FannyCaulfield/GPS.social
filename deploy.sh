#!/usr/bin/env bash
set -euo pipefail

# Déploiement de l'app OpenPortability.
#
#   ./deploy.sh                  build + publication + redémarrage, comme --prod (comportement d'origine)
#   ./deploy.sh --prod           static copié dans le dossier servi par nginx, relance openportability-app.service
#   ./deploy.sh --beta           pas de copie du static (next start le sert), relance helloquitx-app.service
#   ./deploy.sh --install        réinstalle d'abord les paquets
#   ./deploy.sh --install-clean  supprime node_modules avant de réinstaller
#   ./deploy.sh --build-only     s'arrête après le build, ne publie ni ne redémarre
#   ./deploy.sh --admin <dossier>
#                                recopie avant le build le code d'administration
#                                depuis un clone Git séparé (son commit courant)
#
# --install utilise `npm ci` (installation exacte depuis package-lock.json) et
# retombe sur `npm install` si le lockfile est désynchronisé du package.json.
#
# --admin : les chemins d'administration de l'app sont d'abord effacés (sauf
# src/lib/admin/adminAccess.ts), puis remplacés par ceux du clone donné. Le build
# vérifie ensuite que /admin a bien été construit. Sans --admin, rien n'est recopié.

APP_DIR="${APP_DIR:-/home/ubuntu/helloquittex}"

TARGET=""
INSTALL=0
CLEAN=0
BUILD_ONLY=0
ADMIN_SRC=""

# Chemins d'administration, relatifs à la racine de l'app et du clone d'administration.
ADMIN_PATHS=(
  'src/app/[locale]/admin'
  'src/app/api/admin'
  'src/lib/admin'
  'src/lib/__tests__/unit/admin'
)
ADMIN_TESTS_GLOB='src/lib/__tests__/integration/pg-admin-*.test.ts'
ADMIN_KEEP='src/lib/admin/adminAccess.ts'

while [ $# -gt 0 ]; do
  case "$1" in
    --install|-i)   INSTALL=1 ;;
    --install-clean) INSTALL=1; CLEAN=1 ;;
    --build-only)   BUILD_ONLY=1 ;;
    --admin)
      [ $# -ge 2 ] && [ -n "$2" ] || { echo "--admin attend un dossier" >&2; exit 2; }
      ADMIN_SRC="$2"; shift ;;
    --admin=*)
      ADMIN_SRC="${1#--admin=}"
      [ -n "$ADMIN_SRC" ] || { echo "--admin attend un dossier" >&2; exit 2; } ;;
    --prod|--beta)
      [ -z "$TARGET" ] || [ "$TARGET" = "${1#--}" ] || { echo "--beta et --prod s'excluent" >&2; exit 2; }
      TARGET="${1#--}" ;;
    -h|--help)      sed -n '3,21p' "$0"; exit 0 ;;
    *) echo "option inconnue : $1 (voir --help)" >&2; exit 2 ;;
  esac
  shift
done

# La cible : où va le static, quel service relancer (les variables d'environnement priment).
if [ "$TARGET" = "beta" ]; then
  STATIC_DIR=""
  SERVICE="${SERVICE:-helloquitx-app.service}"
else
  STATIC_DIR="${STATIC_DIR:-/var/www/openportability/_next/static}"
  SERVICE="${SERVICE:-openportability-app.service}"
fi
if [ "$BUILD_ONLY" -eq 0 ] && [ -n "$STATIC_DIR" ] && [ ! -d "$STATIC_DIR" ]; then
  echo "le dossier du static $STATIC_DIR n'existe pas : sur la beta, lancer avec --beta ; rien n'est construit" >&2
  exit 1
fi

# Le dossier d'administration se résout avant de changer de dossier (chemin relatif accepté).
if [ -n "$ADMIN_SRC" ]; then
  if [ ! -d "$ADMIN_SRC" ]; then
    echo "--admin : le dossier $ADMIN_SRC n'existe pas, rien n'est construit" >&2
    exit 1
  fi
  ADMIN_SRC="$(cd "$ADMIN_SRC" && pwd -P)"
  if [ "$(git -C "$ADMIN_SRC" rev-parse --show-toplevel 2>/dev/null)" != "$ADMIN_SRC" ]; then
    echo "--admin : $ADMIN_SRC n'est pas la racine d'un dépôt Git, rien n'est construit" >&2
    exit 1
  fi
fi

cd "$APP_DIR"
echo "==> cible  ${TARGET:-prod}  (service $SERVICE$([ -n "$STATIC_DIR" ] && echo ", static $STATIC_DIR"))"
echo "==> app    $APP_DIR  ($(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo 'hors git') $(git rev-parse --short HEAD 2>/dev/null || true))"

if [ -n "$ADMIN_SRC" ]; then
  if [ "$(cd "$ADMIN_SRC" && pwd -P)" = "$(pwd -P)" ]; then
    echo "--admin : le dossier donné est celui de l'app, rien n'est construit" >&2
    exit 1
  fi
  echo "==> admin  $ADMIN_SRC  ($(git -C "$ADMIN_SRC" rev-parse --abbrev-ref HEAD) $(git -C "$ADMIN_SRC" rev-parse --short HEAD))"
  if [ -n "$(git -C "$ADMIN_SRC" status --porcelain -- src)" ]; then
    echo "    attention : des changements non commités dans $ADMIN_SRC/src ne sont pas recopiés"
  fi

  # Effacer les chemins d'administration de l'app, sauf la porte d'accès.
  for p in "${ADMIN_PATHS[@]}"; do
    if [ "$p" = "src/lib/admin" ]; then
      [ -d "$p" ] || continue
      find "$p" -mindepth 1 -maxdepth 1 ! -path "$ADMIN_KEEP" -exec rm -rf {} +
    else
      rm -rf "$p"
    fi
  done
  # shellcheck disable=SC2086
  rm -f $ADMIN_TESTS_GLOB

  # Recopier le commit courant du clone (fichiers suivis seulement), sans la porte d'accès.
  PRESENTS=()
  for p in "${ADMIN_PATHS[@]}" "$ADMIN_TESTS_GLOB"; do
    if [ -n "$(git -C "$ADMIN_SRC" ls-files -- "$p" | head -n 1)" ]; then PRESENTS+=("$p"); fi
  done
  if [ "${#PRESENTS[@]}" -eq 0 ]; then
    echo "--admin : aucun chemin d'administration dans $ADMIN_SRC, rien n'est construit" >&2
    exit 1
  fi
  git -C "$ADMIN_SRC" archive HEAD -- "${PRESENTS[@]}" \
    | tar -x --exclude="$ADMIN_KEEP" -f - -C "$APP_DIR"
  if [ ! -f "$ADMIN_KEEP" ]; then
    echo "--admin : $ADMIN_KEEP manque dans l'app, rien n'est construit" >&2
    exit 1
  fi
  echo "==> admin recopié ($(git -C "$ADMIN_SRC" ls-files -- "${ADMIN_PATHS[@]}" "$ADMIN_TESTS_GLOB" | grep -vxF "$ADMIN_KEEP" | wc -l | tr -d ' ') fichiers)"
fi

if [ "$INSTALL" -eq 1 ]; then
  if [ "$CLEAN" -eq 1 ]; then
    echo "==> suppression de node_modules"
    rm -rf node_modules
  fi
  echo "==> npm ci"
  if ! npm ci --no-audit --no-fund; then
    echo "==> npm ci a échoué (lockfile probablement désynchronisé) — bascule sur npm install"
    npm install --no-audit --no-fund
  fi
fi

echo "==> build"
rm -rf .next
npm run build

if [ -n "$ADMIN_SRC" ] && [ ! -d '.next/server/app/[locale]/admin' ]; then
  echo "--admin : /admin n'apparaît pas dans le build, rien n'est publié" >&2
  exit 1
fi

if [ "$BUILD_ONLY" -eq 1 ]; then
  echo "==> --build-only : on s'arrête ici"
  exit 0
fi

if [ -n "$STATIC_DIR" ]; then
  echo "==> publication du static"
  rm -rf "${STATIC_DIR:?}"/*
  cp -R .next/static/* "$STATIC_DIR"/
  chmod -R u=rwX,g=rX,o=rX "$STATIC_DIR"
else
  echo "==> static servi par l'app : pas de copie"
fi

echo "==> redémarrage de $SERVICE"
sudo systemctl restart "$SERVICE"

# Les copies de l'app sur d'autres ports (<service>-copie@<port>.service, derrière l'upstream de nginx) :
# relancées aussi, sinon elles serviraient l'ancien build, effacé. Aucune copie active : rien à faire.
COPIES="$(systemctl list-units --type=service --state=active --no-legend --plain "${SERVICE%.service}-copie@*" | awk '{print $1}')"
for copie in $COPIES; do
  echo "==> redémarrage de $copie"
  sudo systemctl restart "$copie"
done
echo "==> terminé"
