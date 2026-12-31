# Runs mods/gpslog against mocks of the game, for `nix flake check`
{
  runCommand,
  luajit,
}:
runCommand "gpslog-tests" {nativeBuildInputs = [luajit];} ''
  luajit ${../tests/gpslog/test.lua} ${../mods/gpslog/lua/ge/extensions/gpsLog.lua} "$(mktemp -d)" | tee $out
''
