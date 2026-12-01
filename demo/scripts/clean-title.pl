#!/usr/bin/perl
# Tidies a SoundCloud title for use as a track name:
#   "XROSZ - 04 - Song_260412" -> "Song"
# Strips: a leading "<artist> -", a leading track number ("04 -", "t04 ", "1_"),
# a trailing yymmdd date stamp. Version tags like "v01" are kept.
use strict; use warnings; use utf8;
use open qw(:std :encoding(UTF-8));
use Encode qw(decode);
my $artist = decode('UTF-8', shift // '');
while (my $t = <STDIN>) {
  chomp $t;
  $t =~ s/^\Q$artist\E\s*[-\x{2013}\x{2014}]\s*//i if length $artist;
  $t =~ s/^[tT]?\d{1,3}(?:\s*[-._]\s*|\s+)(?=\S)//;
  $t =~ s/[_ ]\d{6}$//;
  $t =~ s/^\s+|\s+$//g;
  print "$t\n";
}
