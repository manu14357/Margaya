#!/bin/sh
# collect.sh <program> <folder>: copies the program and the shared libraries it
# loads, and nothing else. Installing the packages would also bring a graphics
# stack of 300 MB that the service never uses. Each library's licence text and
# package record come along, so notices and security scanners stay right.
set -eu
program=$1
out=$2
mkdir -p "$out/usr/local/bin" "$out/var/lib/dpkg/status.d" "$out/etc/ssl/certs"
cp "$program" "$out/usr/local/bin/margaya-geometry"
cp -L /etc/ssl/certs/ca-certificates.crt "$out/etc/ssl/certs/"

record() {
  mkdir -p "$out/usr/share/doc/$1"
  cp -L "/usr/share/doc/$1/copyright" "$out/usr/share/doc/$1/copyright"
  dpkg-query -s "$1" > "$out/var/lib/dpkg/status.d/$1"
}
record ca-certificates

ldd "$program" | awk '/not found/ { print "missing: " $0 > "/dev/stderr"; exit 1 } $3 ~ /^\// { print $3 }' |
  while read -r library; do
    file=$(readlink -f "$library")
    package=$(dpkg-query -S "$file" | head -n 1 | cut -d: -f1)
    case $package in
      # The base image has these.
      libc6 | libgcc-s1 | libstdc++6) continue ;;
    esac
    name=$(basename "$library")
    folder="$out$(dirname "$file")"
    mkdir -p "$folder"
    cp "$file" "$folder/$name"
    record "$package"
  done
