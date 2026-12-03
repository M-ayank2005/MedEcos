const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const mongoose = require('mongoose');

let mongodProcess = null;
let tempDbDir = null;

function getFreePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
        srv.on('error', reject);
    });
}

function waitForPort(port, host = '127.0.0.1', timeoutMs = 15000) {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const check = () => {
            const socket = net.createConnection({ port, host });
            socket.once('connect', () => {
                socket.end();
                resolve();
            });
            socket.once('error', () => {
                socket.destroy();
                if (Date.now() - start > timeoutMs) {
                    return reject(new Error(`Timed out waiting for mongod on ${host}:${port}`));
                }
                setTimeout(check, 200);
            });
        };
        check();
    });
}

async function connectTestDb() {
    process.env.NODE_ENV = 'test';
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'medecos_test_jwt_secret_12345';
    process.env.AGORA_APP_ID = process.env.AGORA_APP_ID || '0493c83dfe054c64a38fb68197f703ea';
    process.env.AGORA_APP_CERTIFICATE = process.env.AGORA_APP_CERTIFICATE || '0123456789abcdef0123456789abcdef';

    let uri = process.env.MONGO_TEST_URI;
    if (!uri) {
        const port = await getFreePort();
        tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medecos-jest-db-'));
        const mongodBin = process.env.MONGOD_PATH || 'mongod';
        mongodProcess = spawn(mongodBin, [
            '--dbpath', tempDbDir,
            '--port', String(port),
            '--bind_ip', '127.0.0.1',
            '--quiet'
        ], { stdio: 'ignore' });

        await waitForPort(port);
        uri = `mongodb://127.0.0.1:${port}/medecos_test`;
    }

    await mongoose.connect(uri);
}

async function clearTestDb() {
    const collections = mongoose.connection.collections;
    for (const key of Object.keys(collections)) {
        await collections[key].deleteMany({});
    }
}

async function disconnectTestDb() {
    await mongoose.connection.close();
    if (mongodProcess) {
        mongodProcess.kill();
        mongodProcess = null;
    }
    if (tempDbDir && fs.existsSync(tempDbDir)) {
        try {
            fs.rmSync(tempDbDir, { recursive: true, force: true });
        } catch (_) {}
        tempDbDir = null;
    }
}

module.exports = { connectTestDb, clearTestDb, disconnectTestDb };
