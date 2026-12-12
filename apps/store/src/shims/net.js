export const connect = () => {
  throw new Error("net.connect is not available in the browser");
};
export const createConnection = connect;
export const Socket = class {};
export default { connect, createConnection, Socket };
