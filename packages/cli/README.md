# @factory/cli

The `factory` command.

    factory image build --repo <clone> [--ref factory-pilot] [--rebuild]

`FACTORY_HOME` is required (no default): the factory state directory, e.g. `<Software_Factory_Test>/factory`. It must exist and be a directory; it is resolved with realpath. `--repo` must resolve (realpath) under `$FACTORY_HOME/repos/`. This keeps builds off the user's own checkout. Prints a JSON result.
