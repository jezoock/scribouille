let mounted = 0;

export const mount = () => ++mounted;

/** How many cards there were: the module and the component have the same copy of this file. */
export const count = () => mounted;
