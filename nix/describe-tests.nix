# Runs mods/describe against mocks of the game, for `nix flake check`. It only
# fails on Lua errors: the answers are printed, not compared.
{
  runCommand,
  luajit,
}:
runCommand "describe-tests" {nativeBuildInputs = [luajit];} ''
  luajit ${../tests/describe/test.lua} ${../mods/describe/lua/ge/extensions/gameDescribe.lua} | tee $out
''
