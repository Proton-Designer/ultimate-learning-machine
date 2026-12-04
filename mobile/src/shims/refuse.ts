export const onlyOnTheServer = (name: string) => (): never => {
  throw new Error(`${name} only works on the web server. The phone passes its own signed-in client instead.`);
};
