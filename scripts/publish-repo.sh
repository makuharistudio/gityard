#!/bin/sh
# Create a bare repository in the yard and push the working copy's HEAD to main.
# Usage: scripts/publish-repo.sh <working-copy> [collection-dir]
# collection-dir defaults to ~/gityard.
set -eu

if [ "${1:-}" = "" ] || [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  echo "usage: scripts/publish-repo.sh <working-copy> [collection-dir]" >&2
  exit 2
fi

work=$(cd "$1" && pwd)
collection=${2:-"$HOME/gityard"}
name=$(basename "$work")
case "$name" in
  *.git) bare="$collection/$name" ;;
  *) bare="$collection/$name.git" ;;
esac

stem=$name
case "$stem" in
  *.git) stem=${stem%.git} ;;
esac
if [ "$stem" = ".assets" ]; then
  echo "error: \".assets\" is a reserved name." >&2
  echo "Gityard stores the scan index and image blobs in $collection/.assets and will not publish a repository with that name." >&2
  exit 1
fi

if ! git -C "$work" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "error: $work is not a git working copy" >&2
  exit 1
fi
if ! git -C "$work" rev-parse --verify HEAD >/dev/null 2>&1; then
  echo "error: $work has no commits to push" >&2
  exit 1
fi

mkdir -p "$collection"

if git -C "$bare" rev-parse --is-bare-repository >/dev/null 2>&1; then
  bare_ok=$(git -C "$bare" rev-parse --is-bare-repository)
  if [ "$bare_ok" != "true" ]; then
    echo "error: $bare is a git checkout with a work tree. Use a bare path ending in .git." >&2
    exit 1
  fi
else
  if [ -e "$bare" ]; then
    echo "error: $bare exists but is not a bare git repository." >&2
    echo "Leave the remote path empty, or remove that directory, then run this again." >&2
    exit 1
  fi
  # git init -b needs Git 2.28 or newer. Older Git gets a bare repo and HEAD pointed at main.
  if git init -h 2>&1 | grep -q -- --initial-branch; then
    git init --bare -b main "$bare"
  else
    git init --bare "$bare"
    git -C "$bare" symbolic-ref HEAD refs/heads/main
  fi
fi

if [ "$(git -C "$bare" rev-parse --is-bare-repository)" != "true" ]; then
  echo "error: $bare still does not appear to be a git repository" >&2
  exit 1
fi

if git -C "$work" remote get-url gityard >/dev/null 2>&1; then
  git -C "$work" remote set-url gityard "$bare"
else
  git -C "$work" remote add gityard "$bare"
fi

git -C "$work" push gityard HEAD:main
echo "pushed $work to $bare (branch main)"
