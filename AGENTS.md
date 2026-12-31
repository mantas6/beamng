# AGENTS.md

## After a change is merged

Open a pull request to [mantas6/dots](https://github.com/mantas6/dots), which uses this flake as its `beamng` input:

- Run `nix flake update beamng` and make any other changes needed there, such as for added or renamed mods, options or ports.
- Make one pull request per task, and leave merging to the user.
- Skip it for changes only to docs or tests.
