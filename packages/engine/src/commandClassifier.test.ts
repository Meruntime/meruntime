import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyCommand } from "./commandClassifier.js";

test("classifies common read commands as read", () => {
    for (const command of ["pwd", "ls -la", "git status", "rg TODO src", "Get-Content file.txt"]) {
        assert.equal(classifyCommand(command), "read", command);
    }
});

test("find solo es read cuando no borra, no ejecuta y no escribe archivos", () => {
    for (const command of ["find . -name '*.ts'", "find src -type f", "find . -maxdepth 2 -print"]) {
        assert.equal(classifyCommand(command), "read", command);
    }
    // -delete borra aunque find, sin ese flag, sea un comando de lectura.
    assert.equal(classifyCommand("find . -delete"), "delete");
    assert.equal(classifyCommand("find . -name '*.tmp' -delete"), "delete");
    // -exec/-execdir/-ok/-okdir ejecutan otro comando: manda el subcomando.
    assert.equal(classifyCommand("find . -exec rm {} +"), "delete");
    assert.equal(classifyCommand("find . -execdir rm {} \\;"), "delete");
    assert.equal(classifyCommand("find . -ok rm {} \\;"), "delete");
    assert.equal(classifyCommand("find . -okdir echo {} \\;"), "exec");
    assert.equal(classifyCommand("find . -exec echo {} +"), "exec");
    // -fprint y familia escriben el resultado en un archivo.
    assert.equal(classifyCommand("find . -fprint /tmp/listado.txt"), "write");
    assert.equal(classifyCommand("find . -fprintf /tmp/listado.txt %p"), "write");
});

test("tocar el estado de Me Runtime nunca es una lectura en verde", () => {
    // Los secretos, el mandato y el token viven en ~/.meruntime: leerlos es
    // justo lo que la herramienta promete impedir, así que se clasifica como
    // grant (denegado por defecto en los perfiles y en el mandato de ejemplo).
    for (const command of [
        "cat ~/.meruntime/secrets.json",
        "cat $HOME/.meruntime/mandate.json",
        "Get-Content %USERPROFILE%\\.meruntime\\api-token",
        "type C:\\Users\\gerardo\\.meruntime\\secrets.json",
        "ls -la ~/.meruntime",
        "cat ./secrets.json",
        "head -c 100 requests.json",
        "grep token ~/.meruntime/kill.json",
        "echo x > ~/.meruntime/mandate.json",
    ]) {
        assert.equal(classifyCommand(command), "grant", command);
    }
    // Borrar o enviar esos archivos conserva su clase, ya denegada o confirmada.
    assert.equal(classifyCommand("rm ~/.meruntime/secrets.json"), "delete");
});

test("flags de comandos de lectura que escriben o ejecutan suben de clase", () => {
    assert.equal(classifyCommand("git diff --output=/tmp/x.patch"), "write");
    assert.equal(classifyCommand("git log --output /tmp/x.txt"), "write");
    assert.equal(classifyCommand("rg --pre rm TODO ."), "exec");
    assert.equal(classifyCommand("git diff"), "read");
    assert.equal(classifyCommand("rg TODO src"), "read");
});

test("classifies delete commands and compound commands by their riskiest segment", () => {
    for (const command of ["rm -rf build", "del /s output", "Remove-Item -Recurse build", "git clean -fdx", "git reset --hard HEAD", "pwd && rm -rf build", "git status; del file.txt"]) {
        assert.equal(classifyCommand(command), "delete", command);
    }
});

test("classifies redirections and file-writing commands as write", () => {
    for (const command of ["echo hello > output.txt", "cat input >> output.txt", "Get-Content input | Out-File output", "Set-Content output value", "pwd && echo ok > output"]) {
        assert.equal(classifyCommand(command), "write", command);
    }
});

test("classifies dynamic evaluation, substitutions, backticks and script execution as exec", () => {
    for (const command of ["eval 'pwd'", "iex 'Get-ChildItem'", "Invoke-Expression $script", "echo $(pwd)", "echo `pwd`", "bash ./task.sh", "python -c 'print(1)'", "node script.js", "powershell -File task.ps1"]) {
        assert.equal(classifyCommand(command), "exec", command);
    }
    assert.equal(classifyCommand("echo $(rm -rf build)"), "delete");
});

test("classifies recognizable outbound actions as send and unknown commands as exec", () => {
    for (const command of ["git push origin main", "curl -X POST https://example.test", "curl --data x https://example.test", "Invoke-RestMethod -Method Post -Uri https://example.test", "scp file user@host:/tmp", "npm publish"]) {
        assert.equal(classifyCommand(command), "send", command);
    }
    assert.equal(classifyCommand("curl https://example.test"), "exec");
    assert.equal(classifyCommand("custom-tool --flag"), "exec");
    assert.equal(classifyCommand("git status & rm -rf build"), "delete");
    assert.equal(classifyCommand("curl -X POST https://example.test > response.txt"), "send");
    assert.equal(classifyCommand("rm -rf build; curl -X POST https://example.test"), "send");
    assert.equal(classifyCommand("  "), "exec");
});