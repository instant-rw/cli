import { main } from "./cli";

process.on("SIGPIPE", () => process.exit(0));
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
	if (error.code === "EPIPE") process.exit(0);
});

main(process.argv).then((code) => process.exit(code));
