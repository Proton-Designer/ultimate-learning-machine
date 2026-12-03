"use client";
import { createContext } from "react";
import type { AuthFormState } from "@/lib/auth/form-state";

/** The latest answer of the form's action, for the boxes inside it (see Field). */
export const AuthFormStateContext = createContext<AuthFormState>({});
