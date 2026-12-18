# @factory/cli

The `factory` command.

    factory image build --repo <clone> [--ref factory-pilot] [--rebuild]

`--repo` must resolve (realpath) under `$FACTORY_HOME/repos/`; `FACTORY_HOME` defaults to the sibling `factory/` directory of the project root. This keeps builds off the user's own checkout. Prints a JSON result.
